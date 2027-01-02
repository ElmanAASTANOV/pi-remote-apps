package dev.piremote.bulud

import dev.piremote.bulud.data.Address
import org.junit.Assert.assertEquals
import org.junit.Test

class AddressTest {
    private fun check(typed: String, vararg tries: String) = assertEquals(typed, tries.toList(), Address.tries(typed))

    @Test fun atHome() {
        check("192.168.1.20", "http://192.168.1.20:8099", "http://192.168.1.20", "https://192.168.1.20")
        check("192.168.1.20:8100", "http://192.168.1.20:8100", "https://192.168.1.20:8100")
        check(" raspberrypi.local ", "http://raspberrypi.local:8099", "http://raspberrypi.local", "https://raspberrypi.local")
        check("raspberrypi:8099", "http://raspberrypi:8099", "https://raspberrypi:8099")
        check("[fd00::1]:8099", "http://[fd00::1]:8099", "https://[fd00::1]:8099")
        check("[fd00::1]", "http://[fd00::1]:8099", "http://[fd00::1]", "https://[fd00::1]")
    }

    /** Nobody should send a password without https over the internet, if https is there */
    @Test fun onTheInternet() {
        check("cloud.example.com", "https://cloud.example.com", "http://cloud.example.com", "http://cloud.example.com:8099")
        check("cloud.example.com:8443", "https://cloud.example.com:8443", "http://cloud.example.com:8443")
        check("https://cloud.example.com", "https://cloud.example.com")
        check("HTTPS://Cloud.Example.com/folder/3?x=1", "https://cloud.example.com")
        check("http://cloud.example.com", "http://cloud.example.com", "http://cloud.example.com:8099")
        check("http://cloud.example.com:80", "http://cloud.example.com")
    }

    @Test fun noAddress() {
        for (typed in listOf("", "  ", "my cloud", "ftp://a.b", "http://", "a b.com", "file:///etc", "javascript://x")) check(typed)
    }
}
