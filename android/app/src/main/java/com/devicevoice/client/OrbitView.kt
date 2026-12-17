package com.devicevoice.client

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.util.AttributeSet
import android.view.View
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

class OrbitView(context: Context, attrs: AttributeSet?) : View(context, attrs) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val started = System.nanoTime()
    private val paths = arrayOf(
        floatArrayOf(0.55f, 0.18f, 0.10f, 80f, 235f, 255f),
        floatArrayOf(0.38f, 0.42f, -0.22f, 190f, 140f, 255f),
        floatArrayOf(0.22f, 0.50f, 0.05f, 140f, 210f, 255f)
    )

    override fun onDraw(canvas: Canvas) {
        val t = (System.nanoTime() - started) / 1_000_000_000f
        val cx = width / 2f
        val cy = height / 2f
        val r = min(width, height) * 0.42f
        paint.style = Paint.Style.FILL
        paint.color = Color.argb(70, 120, 70, 210)
        canvas.drawOval(cx - r * 1.15f, cy + r * 0.72f, cx + r * 1.15f, cy + r * 1.55f, paint)
        paint.color = Color.argb(50, 90, 50, 170)
        canvas.drawCircle(cx, cy, r, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 2.2f
        for (path in paths) {
            val line = Path()
            for (i in 0..80) {
                val a = i / 80f * Math.PI.toFloat() * 2f
                val x = cx + cos(a) * r * path[0]
                val y = cy + sin(a) * r * path[1] + cos(a) * r * path[2]
                if (i == 0) line.moveTo(x, y) else line.lineTo(x, y)
            }
            line.close()
            paint.color = Color.argb(170, path[3].toInt(), path[4].toInt(), path[5].toInt())
            canvas.drawPath(line, paint)
        }
        paint.style = Paint.Style.FILL
        paint.color = Color.argb(230, 235, 250, 255)
        canvas.drawCircle(cx, cy, r * 0.06f, paint)
        paint.style = Paint.Style.FILL
        for (n in 0 until 9) {
            val path = paths[n % 3]
            val a = t * 0.9f + n * 0.7f
            val x = cx + cos(a) * r * path[0]
            val y = cy + sin(a) * r * path[1] + cos(a) * r * path[2]
            paint.color = Color.rgb(path[3].toInt(), path[4].toInt(), path[5].toInt())
            canvas.drawCircle(x, y, 7f, paint)
        }
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 3f
        paint.color = Color.argb(200, 220, 210, 255)
        canvas.drawCircle(cx, cy, r, paint)
        paint.color = Color.argb(220, 255, 255, 255)
        paint.strokeWidth = 4f
        val arc = Path()
        arc.addArc(cx - r * 0.8f, cy - r * 0.86f, cx + r * 0.64f, cy + r * 0.58f, 210f, 55f)
        canvas.drawPath(arc, paint)
        postInvalidateOnAnimation()
    }
}
