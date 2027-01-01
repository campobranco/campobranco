package com.campobranco.app;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Build;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;

/**
 * Captura a janela do app para o relato de bug.
 *
 * No WebView nao ha getDisplayMedia e o html2canvas nao parseia o CSS
 * moderno do tema (color-mix), entao a captura web falhava sempre no
 * APK. Aqui a captura e da janela real: PixelCopy (API 26+) enxerga o
 * WebView com aceleracao de hardware; abaixo disso, desenha a decor
 * view num bitmap. O JPEG sai reduzido (largura maxima 720, qualidade
 * 70) para caber no documento do Firestore (limite de 1 MiB).
 */
@CapacitorPlugin(name = "Screenshot")
public class ScreenshotPlugin extends Plugin {
    private static final int MAX_WIDTH = 720;
    private static final int JPEG_QUALITY = 70;

    @PluginMethod
    public void capture(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Sem activity para capturar a tela.");
            return;
        }
        activity.runOnUiThread(() -> captureOnUiThread(activity, call));
    }

    private void captureOnUiThread(Activity activity, PluginCall call) {
        Window window = activity.getWindow();
        View decor = window != null ? window.getDecorView() : null;
        if (decor == null || decor.getWidth() == 0 || decor.getHeight() == 0) {
            call.reject("Janela ainda sem tamanho para capturar.");
            return;
        }
        Bitmap bitmap = Bitmap.createBitmap(
            decor.getWidth(), decor.getHeight(), Bitmap.Config.ARGB_8888);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PixelCopy.request(window, bitmap, result -> {
                if (result == PixelCopy.SUCCESS) {
                    resolve(call, bitmap);
                } else {
                    bitmap.recycle();
                    call.reject("PixelCopy falhou: " + result);
                }
            }, decor.getHandler());
        } else {
            Canvas canvas = new Canvas(bitmap);
            decor.draw(canvas);
            resolve(call, bitmap);
        }
    }

    private void resolve(PluginCall call, Bitmap bitmap) {
        try {
            Bitmap scaled = bitmap;
            if (bitmap.getWidth() > MAX_WIDTH) {
                int height = Math.round(
                    bitmap.getHeight() * (MAX_WIDTH / (float) bitmap.getWidth()));
                scaled = Bitmap.createScaledBitmap(bitmap, MAX_WIDTH, height, true);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
            if (scaled != bitmap) scaled.recycle();
            bitmap.recycle();

            JSObject result = new JSObject();
            result.put("base64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Falha ao codificar a captura: " + e.getMessage(), e);
        }
    }
}
