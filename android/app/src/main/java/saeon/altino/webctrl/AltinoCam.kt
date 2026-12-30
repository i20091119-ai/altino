package saeon.altino.webctrl

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Base64
import android.webkit.JavascriptInterface
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.net.URL

/**
 * 무선(IP) 카메라 받기 — webapp/js/ai/cam.js 가 window.AltinoCam 으로 쓴다.
 *   open(url):Boolean   받기 시작(사설 IP 만).
 *                       altino://주소  알티노 IP카메라: TCP 80, 0xFF 를 보낼 때마다 [길이 4바이트 LE][JPEG] 한 장(docs/AI_LAB.md)
 *                       http://주소…   그 밖의 카메라: MJPEG 이면 이어서, JPG 한 장이면 되풀이해 받는다.
 *   frame(seq):String   seq 보다 새 그림이 있으면 "번호|base64(JPEG)", 없으면 ""
 *   status():String     잘못됐으면 까닭, 아니면 ""
 *   close()
 * 카메라가 스스로 와이파이(인터넷 없음)를 띄우는 방식이면 안드로이드가 요청을 이동통신으로 보낼 수 있다
 * → 와이파이 망을 찾아 그 망으로만 연다.
 */
class AltinoCam(private val ctx: Context) {
    private class Job(val uri: URI) {
        @Volatile var stop = false; @Volatile var conn: HttpURLConnection? = null; @Volatile var sock: Socket? = null
        fun cut() { try { sock?.close() } catch (_: Exception) {}; try { conn?.disconnect() } catch (_: Exception) {} }
    }

    @Volatile private var job: Job? = null
    @Volatile private var err = ""
    private val lock = Any()
    private var seq = 0
    private var latest: ByteArray? = null

    @JavascriptInterface
    fun open(address: String): Boolean {
        close()
        val u = try { URI(address) } catch (e: Exception) { return false }
        if ((u.scheme != "http" && u.scheme != "altino") || !PRIVATE.matches(u.host ?: "")) return false
        val j = Job(u); err = ""; job = j
        Thread({ if (u.scheme == "altino") runAltino(j) else run(j) }, "altino-cam").apply { isDaemon = true; start() }
        return true
    }

    @JavascriptInterface
    fun close() {
        val j = job ?: return
        job = null; j.stop = true
        Thread { j.cut() }.start()                  // 끊기가 막힐 수 있어 웹 호출을 붙잡지 않게 따로 끊는다
        synchronized(lock) { latest = null }
    }

    @JavascriptInterface
    fun status(): String = err

    @JavascriptInterface
    fun frame(after: Int): String {
        val n: Int; val b: ByteArray
        synchronized(lock) { b = latest ?: return ""; n = seq; if (n == after) return "" }
        return "$n|" + Base64.encodeToString(b, Base64.NO_WRAP)
    }

    private fun publish(j: Job, b: ByteArray) { if (job === j) synchronized(lock) { latest = b; seq++ } }

    private fun wifi(): Network? = try {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        @Suppress("DEPRECATION")
        cm.allNetworks.firstOrNull { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
    } catch (e: Exception) { null }

    private fun connect(j: Job): HttpURLConnection {
        val c = (URL(j.uri.toString()).let { wifi()?.openConnection(it) ?: it.openConnection() }) as HttpURLConnection
        c.connectTimeout = 2000; c.readTimeout = 5000; c.useCaches = false
        c.instanceFollowRedirects = false           // 바깥 주소로 넘어가지 않게
        j.conn = c
        if (c.responseCode != 200) throw Exception("응답 ${c.responseCode}")
        return c
    }

    /** 알티노 IP카메라: 한 장 달라고(0xFF) 하고 [길이][JPEG]를 받기를 되풀이 */
    private fun runAltino(j: Job) {
        try {
            val s = wifi()?.socketFactory?.createSocket() ?: Socket()
            j.sock = s; if (j.stop) return
            s.connect(InetSocketAddress(j.uri.host, if (j.uri.port > 0) j.uri.port else 80), 2000)
            s.soTimeout = 3000; s.tcpNoDelay = true
            val input = DataInputStream(BufferedInputStream(s.getInputStream(), 32768)); val out = s.getOutputStream()
            while (!j.stop) {
                out.write(0xFF); out.flush()
                val n = Integer.reverseBytes(input.readInt())
                if (n < 4 || n > MAX) throw Exception("알티노 카메라가 아니에요")
                val b = ByteArray(n); input.readFully(b)
                if (b[0] != 0xFF.toByte() || b[1] != 0xD8.toByte()) throw Exception("그림이 아니에요")
                publish(j, b); Thread.sleep(40)
            }
        } catch (e: Exception) {
            if (!j.stop && job === j) err = e.message ?: "연결 실패"
        } finally { j.cut() }
    }

    private fun run(j: Job) {
        try {
            while (!j.stop) {
                val c = connect(j)
                val type = (c.contentType ?: "").lowercase()
                val input = BufferedInputStream(c.inputStream, 32768)
                if (type.startsWith("image/")) {
                    val b = readAll(input); c.disconnect()
                    if (b.isNotEmpty()) publish(j, b)
                    Thread.sleep(80)
                } else if (type.startsWith("multipart/")) {
                    while (!j.stop) publish(j, nextJpeg(input) ?: break)
                    if (!j.stop) throw Exception("영상이 끊겼어요")
                } else throw Exception("영상이 아니에요")
            }
        } catch (e: Exception) {
            if (!j.stop && job === j) err = e.message ?: "연결 실패"
        } finally { j.cut() }
    }

    private fun readAll(i: InputStream): ByteArray {
        val o = ByteArrayOutputStream(); val b = ByteArray(16384)
        while (true) { val n = i.read(b); if (n < 0) break; o.write(b, 0, n); if (o.size() > MAX) throw Exception("그림이 너무 커요") }
        return o.toByteArray()
    }

    /** 이어지는 바이트에서 JPEG 한 장(FFD8 … FFD9). 끝나면 null */
    private fun nextJpeg(i: InputStream): ByteArray? {
        var p = 0
        while (true) { val b = i.read(); if (b < 0) return null; if (p == 0xFF && b == 0xD8) break; p = b }
        val o = ByteArrayOutputStream(32768); o.write(0xFF); o.write(0xD8); p = 0
        while (true) {
            val b = i.read(); if (b < 0) return null
            o.write(b); if (p == 0xFF && b == 0xD9) return o.toByteArray()
            if (o.size() > MAX) return ByteArray(0)
            p = b
        }
    }

    private companion object {
        const val MAX = 4_000_000
        val PRIVATE = Regex("^(10\\.\\d+|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.\\d+\\.\\d+$")
    }
}
