package app.ember.habits

import java.util.Locale

/** A fixed UUIDv7 in the wire form (lowercase, dashed) for test record [n], so tests can still name rows by number. */
internal fun uuid(n: Long): String = String.format(Locale.ROOT, "0190a000-0000-7000-8000-%012d", n)
