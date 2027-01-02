package dev.piremote.bulud.data

import java.util.Locale

/**
 * What the app says, in the three languages of Bulud. The phone says which one.
 * "one¦many" has a form of its own for one, and {n} becomes the number.
 */
fun t(en: String, de: String, az: String): String = when (Locale.getDefault().language) {
    "de" -> de
    "az" -> az
    else -> en
}

fun t(n: Int, en: String, de: String, az: String): String {
    val forms = t(en, de, az).split('¦')
    return (if (n == 1) forms.first() else forms.last()).replace("{n}", "$n")
}
