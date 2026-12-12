"use client";
import { useState } from "react";
import { Download, FileText, Send } from "lucide-react";
import type { Invoice } from "@/lib/api";
import { downloadFile, fetchInvoicePdf, openPdf, shareInvoice } from "@/lib/hooks";
import { Button } from "@/components/ui";

export function ShareButtons({ inv }: { inv: Invoice }) {
  const [busy, setBusy] = useState<"share" | "pdf" | "dl" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(kind: "share" | "pdf" | "dl", fn: () => Promise<void>) {
    setBusy(kind); setMsg(null);
    try { await fn(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <div className="space-y-2">
      <Button variant="whatsapp" size="lg" className="h-16 w-full text-lg" loading={busy === "share"}
        onClick={() => run("share", async () => {
          const r = await shareInvoice(inv);
          if (r === "fallback") setMsg("PDF downloaded — attach it in the WhatsApp chat that opened.");
        })}>
        <Send className="h-6 w-6" /> Share on WhatsApp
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
