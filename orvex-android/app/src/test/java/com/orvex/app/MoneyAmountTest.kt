package com.orvex.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MoneyAmountTest {
    @Test fun parsesWholeAndFractionalAmounts() {
        assertEquals(12500L, MoneyAmount.parseToMinorUnits("125"))
        assertEquals(12550L, MoneyAmount.parseToMinorUnits("125.50"))
    }

    @Test fun parsesArabicDigitsAndDecimalSeparator() {
        assertEquals(12345L, MoneyAmount.parseToMinorUnits("١٢٣٫٤٥"))
        assertEquals(12345L, MoneyAmount.parseToMinorUnits("۱۲۳,۴۵"))
    }

    @Test fun rejectsInvalidOrAmbiguousAmounts() {
        assertNull(MoneyAmount.parseToMinorUnits(""))
        assertNull(MoneyAmount.parseToMinorUnits("-1"))
        assertNull(MoneyAmount.parseToMinorUnits("1.234"))
        assertNull(MoneyAmount.parseToMinorUnits("1.2.3"))
        assertNull(MoneyAmount.parseToMinorUnits("abc"))
    }
}
