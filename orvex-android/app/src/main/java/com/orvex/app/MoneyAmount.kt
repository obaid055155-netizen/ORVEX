package com.orvex.app

import java.math.BigDecimal
import java.math.RoundingMode

/**
 * Parses a user-entered amount into integer minor currency units.
 * Accepts Arabic-Indic digits and Arabic decimal separator.
 * More than two fractional digits are rejected instead of silently rounded.
 */
object MoneyAmount {
    fun parseToMinorUnits(input: String): Long? {
        val normalized = buildString {
            for (character in input.trim()) {
                append(
                    when (character) {
                        in '٠'..'٩' -> ('0'.code + (character.code - '٠'.code)).toChar()
                        in '۰'..'۹' -> ('0'.code + (character.code - '۰'.code)).toChar()
                        '٫', ',' -> '.'
                        else -> character
                    }
                )
            }
        }
        if (normalized.isEmpty() || normalized.startsWith("-") || normalized.count { it == '.' } > 1) return null
        if (!normalized.matches(Regex("\\d+(\\.\\d{0,2})?"))) return null
        return runCatching {
            BigDecimal(normalized)
                .setScale(2, RoundingMode.UNNECESSARY)
                .movePointRight(2)
                .longValueExact()
        }.getOrNull()
    }
}
