"use client";
import { useState } from "react";
import { Download, FileText, ImageIcon, Send } from "lucide-react";
import type { Invoice } from "@/lib/api";
import { downloadFile, fetchInvoicePdf, openPdf, shareInvoice } from "@/lib/hooks";
import { Button } from "@/components/ui";

type Action = "photo" | "sharePdf" | "pdf" | "dl";

/** Bill sharing: a photo for customers who don't open PDFs, or the PDF itself. */
export function ShareButtons({ inv }: { inv: Invoice }) {
  const [busy, setBusy] = useState<Action | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(kind: Action, fn: () => Promise<void>) {
    setBusy(kind); setMsg(null);
    try { await fn(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(null); }
  }

  const share = (as: "photo" | "pdf") => run(as === "photo" ? "photo" : "sharePdf", async () => {
    const r = await shareInvoice(inv, as);
    if (r === "fallback") setMsg(`${as === "photo" ? "Photo" : "PDF"} downloaded — attach it in the WhatsApp chat that opened.`);
  });

  return (
    <div className="space-y-2">
      <Button variant="whatsapp" size="lg" className="h-16 w-full text-lg" loading={busy === "photo"} disabled={busy !== null} onClick={() => share("photo")}>
        <ImageIcon className="h-6 w-6" /> Send Photo on WhatsApp
      </Button>
      <Button variant="outline" size="lg" className="w-full" loading={busy === "sharePdf"} disabled={busy !== null} onClick={() => share("pdf")}>
        <Send className="h-5 w-5" /> Send PDF on WhatsApp
      </Button>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" size="lg" loading={busy === "pdf"} onClick={() => run("pdf", () => openPdf(inv))}>
          <FileText className="h-5 w-5" /> View PDF
        </Button>
        <Button variant="outline" size="lg" loading={busy === "dl"} onClick={() => run("dl", async () => downloadFile(await fetchInvoicePdf(inv)))}>
          <Download className="h-5 w-5" /> Download
        </Button>
      </div>
      {msg && <p className="text-center text-sm text-stone-600">{msg}</p>}
    </div>
  );
}
