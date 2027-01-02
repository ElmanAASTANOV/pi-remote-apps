package dev.piremote.bulud.ui

import android.content.Context
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.annotation.DrawableRes
import androidx.compose.ui.graphics.Color
import dev.piremote.bulud.R
import dev.piremote.bulud.data.Act
import dev.piremote.bulud.data.ApiError
import dev.piremote.bulud.data.Item
import dev.piremote.bulud.data.NoAddress
import dev.piremote.bulud.data.NotBulud
import dev.piremote.bulud.data.SignedOut
import dev.piremote.bulud.data.t
import java.io.IOException
import java.text.NumberFormat
import java.util.Date

/** As the page of Bulud counts: 1000 make a kB */
fun formatSize(bytes: Long): String {
    var size = bytes.toDouble()
    var unit = 0
    while (size >= 999.5 && unit < 4) {
        size /= 1000
        unit++
    }
    val number = NumberFormat.getInstance().apply { maximumFractionDigits = if (unit > 1 && size < 99.5) 1 else 0 }
    return "${number.format(size)} ${listOf("B", "kB", "MB", "GB", "TB")[unit]}"
}

/** "14:05" today, "Yesterday", or "12 Mar 2026" */
fun formatWhen(context: Context, millis: Long): String = when {
    millis <= 0L -> ""
    DateUtils.isToday(millis) -> DateFormat.getTimeFormat(context).format(Date(millis))
    DateUtils.isToday(millis + DateUtils.DAY_IN_MILLIS) -> t("Yesterday", "Gestern", "Dünən")
    else -> DateUtils.formatDateTime(context, millis, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH)
}

fun formatDay(context: Context, millis: Long): String = DateUtils.formatDateTime(context, millis, DateUtils.FORMAT_SHOW_DATE)

/** What a file is, for its icon and for the way to show it */
enum class Kind(@DrawableRes val icon: Int, val color: Color, val types: Set<String>) {
    FOLDER(R.drawable.ic_folder, Color(0xFF3F739E), setOf("folder")),
    IMAGE(R.drawable.ic_image, Color(0xFF2C8C7C), setOf("avif", "bmp", "gif", "heic", "heif", "ico", "jpeg", "jpg", "png", "svg", "tif", "tiff", "webp")),
    VIDEO(R.drawable.ic_film, Color(0xFF7F6DB5), setOf("3gp", "avi", "m4v", "mkv", "mov", "mp4", "mpeg", "mpg", "webm")),
    AUDIO(R.drawable.ic_music, Color(0xFFB5577F), setOf("aac", "flac", "m4a", "mp3", "ogg", "opus", "wav")),
    PDF(R.drawable.ic_file_text, Color(0xFFBE5A50), setOf("pdf")),
    SHEET(R.drawable.ic_file_spreadsheet, Color(0xFF35875F), setOf("csv", "ods", "tsv", "xls", "xlsx")),
    SLIDES(R.drawable.ic_presentation, Color(0xFFC0782D), setOf("odp", "ppt", "pptx")),
    DOCUMENT(R.drawable.ic_file_text, Color(0xFF3F78B5), setOf("doc", "docx", "epub", "md", "odt", "rtf", "txt")),
    ARCHIVE(R.drawable.ic_file_archive, Color(0xFFA9822F), setOf("7z", "gz", "rar", "tar", "zip")),
    CODE(
        R.drawable.ic_file_code, Color(0xFF6B8299),
        "c conf cpp css geojson go h htm html ini java js json jsonl jsx log py rs sh sql toml ts tsx webmanifest xml yaml yml".split(' ').toSet(),
    ),
    OTHER(R.drawable.ic_file, Color(0xFF7D8A96), emptySet());

    companion object {
        fun of(type: String) = entries.find { type in it.types } ?: OTHER
    }
}

val Item.kind get() = Kind.of(type)

/** The phone shows these by itself */
val Item.isForViewer get() = kind == Kind.VIDEO || kind == Kind.AUDIO || (kind == Kind.IMAGE && type !in setOf("ico", "svg", "tif", "tiff"))

/** The page of Bulud shows these, and most of them can be changed there */
val Item.isForPage get() = type in setOf("pdf", "docx", "xlsx", "csv", "tsv", "svg", "txt", "md") || kind == Kind.CODE

/** Only the page can change a picture, and the phone shows it better */
val Item.canEditPicture get() = canEdit && type in setOf("jpg", "jpeg", "png", "webp", "bmp", "avif") && size < 60_000_000

fun explain(error: Throwable): String = when (error) {
    is SignedOut -> t("Please sign in again.", "Bitte melde dich neu an.", "Zəhmət olmasa, yenidən daxil olun.")
    is NoAddress -> t("This is not an address. It looks like 192.168.1.20:8099 or https://cloud.example.com.", "Das ist keine Adresse. Sie sieht aus wie 192.168.1.20:8099 oder https://cloud.example.com.", "Bu, ünvan deyil. Ünvan belə görünür: 192.168.1.20:8099 və ya https://cloud.example.com.")
    is NotBulud ->
        if (error.isOld) t("This Bulud is too old for the app. Update it to 0.4.0 or newer in the Store of Pi Remote.", "Dieses Bulud ist zu alt für die App. Aktualisiere es im Store von Pi Remote auf 0.4.0 oder neuer.", "Bu Bulud tətbiq üçün köhnədir. Onu Pi Remote-un Store bölməsində 0.4.0 və ya daha yeni versiyaya yeniləyin.")
        else t("Something answers there, but it is not Bulud. Check the address and the port.", "Dort antwortet etwas, aber es ist nicht Bulud. Prüfe Adresse und Port.", "Orada nəsə cavab verir, amma bu, Bulud deyil. Ünvanı və portu yoxlayın.")
    is ApiError -> explainWord(error.word, error.status, error.message)
    is IOException -> t("Could not reach Bulud.", "Bulud ist nicht erreichbar.", "Bulud-a çatmaq olmur.")
    else -> t("Something went wrong.", "Etwas ging schief.", "Nəsə alınmadı.")
}

fun explainWord(word: String, status: Int = 0, text: String? = null): String = when (word) {
    "changed" -> t("Somebody saved a newer version in the meantime.", "Jemand hat inzwischen eine neuere Version gespeichert.", "Bu arada kimsə daha yeni versiya saxlayıb.")
    "disk" -> t("The disk of the device is full.", "Die Platte des Geräts ist voll.", "Cihazın diski doludur.")
    "full" -> t("There is not enough room left.", "Es ist nicht genug Platz übrig.", "Kifayət qədər yer qalmayıb.")
    "gone" -> t("The disk with the files is not there.", "Die Platte mit den Dateien ist nicht da.", "Faylların olduğu disk yerində deyil.")
    "exists" -> t("There is something with this name already.", "Es gibt schon etwas mit diesem Namen.", "Bu adda artıq nəsə var.")
    "missing" -> t("This is not there any more.", "Das gibt es nicht mehr.", "Bu, artıq yoxdur.")
    "wrong" -> t("The username or the password is not right.", "Benutzername oder Passwort stimmt nicht.", "İstifadəçi adı və ya parol düzgün deyil.")
    "wrong-old" -> t("The old password is not right.", "Das alte Passwort stimmt nicht.", "Köhnə parol düzgün deyil.")
    "code-wrong" -> t("This code is not right.", "Dieser Code stimmt nicht.", "Bu kod düzgün deyil.")
    "off" -> t("This account is deactivated.", "Dieses Konto ist deaktiviert.", "Bu hesab deaktiv edilib.")
    "busy" -> t("Others are trying right now. Try again in a moment.", "Gerade versuchen es andere. Versuche es gleich noch einmal.", "Hazırda başqaları cəhd edir. Bir azdan yenidən yoxlayın.")
    else -> if (status == 403) t("You may not do this.", "Das darfst du nicht.", "Buna icazəniz yoxdur.") else text ?: t("Did not work.", "Hat nicht geklappt.", "Alınmadı.")
}

/** What somebody else did, and to what */
fun describe(act: Act, ownId: String): Pair<String, String> {
    val who = act.who?.label ?: t("Somebody", "Jemand", "Kimsə")
    val n = act.many
    val isFolder = act.item?.dir == true
    val title = when (act.what) {
        "share" -> if (act.whom?.id?.toString() == ownId || act.whom == null) {
            if (isFolder) t("$who shared a folder with you", "$who hat einen Ordner mit dir geteilt", "$who sizinlə qovluq paylaşdı") else t("$who shared a file with you", "$who hat eine Datei mit dir geteilt", "$who sizinlə fayl paylaşdı")
        } else t("$who shared something", "$who hat etwas geteilt", "$who nəsə paylaşdı")
        "add" -> t(n, "$who added a file¦$who added {n} files", "$who hat eine Datei hinzugefügt¦$who hat {n} Dateien hinzugefügt", "$who fayl əlavə etdi¦$who {n} fayl əlavə etdi")
        "folder" -> t(n, "$who made a folder¦$who made {n} folders", "$who hat einen Ordner angelegt¦$who hat {n} Ordner angelegt", "$who qovluq yaratdı¦$who {n} qovluq yaratdı")
        "change" -> t("$who changed a file", "$who hat eine Datei geändert", "$who faylı dəyişdi")
        "rename" -> t("$who gave something a new name", "$who hat etwas umbenannt", "$who adı dəyişdi")
        "move" -> t("$who moved something", "$who hat etwas verschoben", "$who nəyisə köçürdü")
        "copy" -> t("$who copied something", "$who hat etwas kopiert", "$who nəyisə kopyaladı")
        "trash" -> t("$who put something into the trash", "$who hat etwas in den Papierkorb gelegt", "$who nəyisə zibil qutusuna atdı")
        "restore" -> t("$who brought something back from the trash", "$who hat etwas aus dem Papierkorb geholt", "$who nəyisə zibil qutusundan qaytardı")
        "delete" -> t("$who deleted something for good", "$who hat etwas endgültig gelöscht", "$who nəyisə həmişəlik sildi")
        "back" -> t("$who went back to an earlier version", "$who hat eine frühere Version zurückgeholt", "$who əvvəlki versiyanı qaytardı")
        else -> who
    }
    return title to act.name
}
