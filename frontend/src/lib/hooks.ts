"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, API_URL, getToken, type Invoice } from "./api";
import { waLink } from "./format";

/** Minimal data-fetching hook: { data, error, loading, reload }. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await api.get<T>(path);
      if (my === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (my === seq.current) setError((e as Error).message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export async function fetchInvoicePdf(inv: Pick<Invoice, "id" | "invoice_number" | "customer_name">): Promise<File> {
  const blob = await api.blob(`/api/invoices/${inv.id}/pdf`);
  return new File([blob], `${billFileName(inv)}.pdf`, { type: "application/pdf" });
}

/** The bill as one PNG picture (same layout as the PDF). */
export async function fetchInvoiceImage(inv: Pick<Invoice, "id" | "invoice_number" | "customer_name">): Promise<File> {
  const blob = await api.blob(`/api/invoices/${inv.id}/image`);
  return new File([blob], `${billFileName(inv)}.png`, { type: "image/png" });
}

const billFileName = (inv: Pick<Invoice, "invoice_number" | "customer_name">) =>
  `${inv.invoice_number.replace(/\//g, "-")}_${inv.customer_name.replace(/[^\w]+/g, "_")}`;

/**
 * Share the bill on WhatsApp, as a photo (short message) or a PDF (full message).
 * 1) Android Chrome / installed PWA: native share sheet with the file attached + message.
 * 2) Fallback: download the file and open WhatsApp chat with the message prefilled.
 */
export async function shareInvoice(inv: Invoice, as: "photo" | "pdf"): Promise<"shared" | "fallback" | "cancelled"> {
  const text = (as === "photo" ? inv.whatsapp_message_short : inv.whatsapp_message) || "";
  const file = as === "photo" ? await fetchInvoiceImage(inv) : await fetchInvoicePdf(inv);
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], text, title: `Bill ${inv.invoice_number}` });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  downloadFile(file);
  window.open(waLink(inv.customer_phone, text), "_blank", "noopener");
  return "fallback";
}

export function downloadFile(file: Blob, name?: string) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name || (file instanceof File ? file.name : "download");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function openPdf(inv: Pick<Invoice, "id" | "invoice_number" | "customer_name">) {
  const win = window.open("", "_blank"); // open synchronously to avoid popup blockers
  const file = await fetchInvoicePdf(inv);
  const url = URL.createObjectURL(file);
  if (win) win.location.href = url; else downloadFile(file);
}

export async function downloadReport(path: string, name: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error("Download failed");
  downloadFile(await res.blob(), name);
}
