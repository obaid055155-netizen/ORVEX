package com.orvex.erp;

import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Free native Android PrintManager bridge for ORVEX.
 * Supports printing HTML documents (Arabic RTL invoices, barcode labels, reports)
 * and local PDF files (content:// or file:// URIs) without window.print().
 */
@CapacitorPlugin(name = "OrvexPrint")
public class OrvexPrintPlugin extends Plugin {
    private WebView activeWebView;

    @PluginMethod
    public void printHtml(final PluginCall call) {
        final String html = call.getString("html", "");
        final String jobName = call.getString("jobName", "ORVEX-Document");

        if (html == null || html.trim().isEmpty()) {
            call.reject("محتوى الطباعة فارغ");
            return;
        }

        if (getActivity() == null) {
            call.reject("تعذر الوصول إلى واجهة الطباعة");
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                if (activeWebView != null) {
                    activeWebView.destroy();
                    activeWebView = null;
                }

                WebView webView = new WebView(getActivity());
                WebSettings ws = webView.getSettings();
                ws.setJavaScriptEnabled(false);
                ws.setAllowFileAccess(false);
                ws.setAllowContentAccess(false);
                ws.setLoadWithOverviewMode(true);
                ws.setUseWideViewPort(true);

                webView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        return true;
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        try {
                            PrintManager printManager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                            if (printManager == null) {
                                call.reject("خدمة الطباعة غير متاحة على هذا الجهاز");
                                return;
                            }
                            PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(jobName);
                            PrintAttributes attrs = new PrintAttributes.Builder()
                                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                                    .build();
                            printManager.print(jobName, adapter, attrs);
                            JSObject ret = new JSObject();
                            ret.put("started", true);
                            call.resolve(ret);
                        } catch (Exception e) {
                            call.reject("تعذر بدء الطباعة: " + e.getMessage());
                        }
                    }
                });

                activeWebView = webView;
                webView.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                call.reject("تعذر تهيئة الطباعة: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void printPdf(final PluginCall call) {
        final String uriStr = call.getString("uri", "");
        final String jobName = call.getString("jobName", "ORVEX-PDF");

        if (uriStr == null || uriStr.trim().isEmpty()) {
            call.reject("مسار ملف PDF غير محدد");
            return;
        }

        if (getActivity() == null) {
            call.reject("تعذر الوصول إلى واجهة الطباعة");
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                PrintManager printManager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    call.reject("خدمة الطباعة غير متاحة على هذا الجهاز");
                    return;
                }

                final Uri targetUri = Uri.parse(uriStr);
                PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
                    @Override
                    public void onLayout(
                            PrintAttributes oldAttributes,
                            PrintAttributes newAttributes,
                            CancellationSignal cancellationSignal,
                            LayoutResultCallback callback,
                            Bundle extras
                    ) {
                        if (cancellationSignal.isCanceled()) {
                            callback.onLayoutCancelled();
                            return;
                        }
                        PrintDocumentInfo info = new PrintDocumentInfo.Builder(jobName)
                                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                                .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                                .build();
                        callback.onLayoutFinished(info, !newAttributes.equals(oldAttributes));
                    }

                    @Override
                    public void onWrite(
                            PageRange[] pages,
                            ParcelFileDescriptor destination,
                            CancellationSignal cancellationSignal,
                            WriteResultCallback callback
                    ) {
                        InputStream in = null;
                        OutputStream out = null;
                        try {
                            if ("content".equals(targetUri.getScheme())) {
                                in = getContext().getContentResolver().openInputStream(targetUri);
                            } else {
                                String path = targetUri.getPath();
                                in = new FileInputStream(new File(path != null ? path : uriStr));
                            }
                            if (in == null) {
                                callback.onWriteFailed("تعذر قراءة ملف PDF");
                                return;
                            }
                            out = new FileOutputStream(destination.getFileDescriptor());
                            byte[] buf = new byte[16384];
                            int len;
                            while ((len = in.read(buf)) > 0) {
                                if (cancellationSignal.isCanceled()) {
                                    callback.onWriteCancelled();
                                    return;
                                }
                                out.write(buf, 0, len);
                            }
                            out.flush();
                            callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
                        } catch (Exception e) {
                            callback.onWriteFailed(e.getMessage());
                        } finally {
                            try {
                                if (in != null) in.close();
                            } catch (Exception ignored) {
                            }
                            try {
                                if (out != null) out.close();
                            } catch (Exception ignored) {
                            }
                        }
                    }
                };

                PrintAttributes attrs = new PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                        .build();
                printManager.print(jobName, adapter, attrs);

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("تعذر طباعة ملف PDF: " + e.getMessage());
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (activeWebView != null) {
            try {
                activeWebView.destroy();
            } catch (Exception ignored) {
            }
            activeWebView = null;
        }
        super.handleOnDestroy();
    }
}
