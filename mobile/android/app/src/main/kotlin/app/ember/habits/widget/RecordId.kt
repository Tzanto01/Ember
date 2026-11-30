package app.ember.habits.widget

import java.util.regex.Pattern

/**
 * Habit, routine and mood ids as the native code holds them: text. Current ids are UUIDs, lowercase with dashes
 * (contract "Record ids v1.34"). Ids an older app version stored are whole numbers above 0; they are kept as their
 * digits, never sent to the server, and handed to JS, which derives the current id from them. Native code never
 * derives ids itself.
 */
internal object RecordId {

    private val UUID: Pattern = Pattern.compile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val LEGACY: Pattern = Pattern.compile("^[1-9][0-9]{0,18}$")

    /** Whether [id] is a current id, a lowercase dashed UUID. */
    fun isUuid(id: String?) = id != null && UUID.matcher(id).matches()

    /** Whether [id] is an old id's digits. */
    fun isLegacy(id: String?) = id != null && LEGACY.matcher(id).matches() && id.toLongOrNull() != null

    /**
     * [value] (a JSON value or an intent extra) as an id: a current id or legacy digits as they are, an integer above
     * 0 as its digits, anything else null.
     */
    fun of(value: Any?): String? =
        when (value) {
            is String -> if (isUuid(value) || isLegacy(value)) value else null
            is Int, is Long -> (value as Number).toLong().takeIf { it > 0 }?.toString()
            else -> null
        }
}
