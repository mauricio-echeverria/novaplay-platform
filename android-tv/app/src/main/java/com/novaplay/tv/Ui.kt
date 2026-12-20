package com.novaplay.tv

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Identidad visual NovaPlay: fondo #09090F, primario #7C3AED, secundario #A78BFA. Foco SIEMPRE visible (borde claro). */
object Ui {
    const val BG = 0xFF09090F.toInt()
    const val PRIMARY = 0xFF7C3AED.toInt()
    const val SECONDARY = 0xFFA78BFA.toInt()
    const val SURFACE = 0xFF1A1A26.toInt()
    const val TEXT = 0xFFF4F4F8.toInt()
    const val MUTED = 0xFF9A9AB0.toInt()
    const val ERROR = 0xFFF87171.toInt()
    const val OK = 0xFF34D399.toInt()

    fun dp(ctx: Context, v: Int) = (v * ctx.resources.displayMetrics.density + 0.5f).toInt()

    private fun box(ctx: Context, fill: Int, stroke: Int, strokeDp: Int) = GradientDrawable().apply {
        cornerRadius = dp(ctx, 12).toFloat()
        setColor(fill)
        setStroke(dp(ctx, strokeDp), stroke)
    }

    fun button(ctx: Context, label: String, primary: Boolean = false, onClick: () -> Unit): Button = Button(ctx).apply {
        text = label
        isAllCaps = false
        setTextColor(TEXT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
        typeface = Typeface.DEFAULT_BOLD
        isFocusable = true
        isFocusableInTouchMode = true
        minimumHeight = dp(ctx, 56)
        setPadding(dp(ctx, 28), dp(ctx, 8), dp(ctx, 28), dp(ctx, 8))
        stateListAnimator = null
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), box(ctx, PRIMARY, Color.WHITE, 3))
            addState(intArrayOf(android.R.attr.state_pressed), box(ctx, PRIMARY, Color.WHITE, 3))
            addState(intArrayOf(), box(ctx, if (primary) PRIMARY else SURFACE, if (primary) SECONDARY else 0xFF33334A.toInt(), 1))
        }
        setOnClickListener { onClick() }
    }

    fun text(ctx: Context, s: String, sizeSp: Float, color: Int = TEXT, bold: Boolean = false, center: Boolean = true): TextView = TextView(ctx).apply {
        text = s
        setTextColor(color)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        if (bold) typeface = Typeface.DEFAULT_BOLD
        if (center) gravity = Gravity.CENTER
    }

    fun column(ctx: Context): LinearLayout = LinearLayout(ctx).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setBackgroundColor(BG)
    }

    fun lp(w: Int = ViewGroup.LayoutParams.WRAP_CONTENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT, top: Int = 0, ctx: Context? = null) =
        LinearLayout.LayoutParams(w, h).apply { if (ctx != null) topMargin = dp(ctx, top) }

    fun brand(ctx: Context): View = LinearLayout(ctx).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        addView(android.widget.ImageView(ctx).apply { setImageResource(R.drawable.ic_mark) }, LinearLayout.LayoutParams(dp(ctx, 64), dp(ctx, 64)))
        addView(TextView(ctx).apply {
            text = "NOVA"; setTextColor(Color.WHITE); setTextSize(TypedValue.COMPLEX_UNIT_SP, 40f); typeface = Typeface.DEFAULT_BOLD; letterSpacing = 0.08f
            setPadding(dp(ctx, 12), 0, 0, 0)
        })
        addView(TextView(ctx).apply {
            text = "PLAY"; setTextColor(SECONDARY); setTextSize(TypedValue.COMPLEX_UNIT_SP, 40f); typeface = Typeface.DEFAULT_BOLD; letterSpacing = 0.08f
        })
    }
}
