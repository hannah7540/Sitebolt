import { extensionFromStoragePath } from "@/lib/owner-builder/storage";

function sanitizePart(value: string): string {
  return String(value ?? "")
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "Unknown";
}

export function obDocumentFileName(input: {
  signedInAt: string;
  fullName: string;
  companyName: string;
  storagePath: string;
}): string {
  const date = new Date(input.signedInAt);
  const y = Number.isNaN(date.getTime())
    ? "unknown-date"
    : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  const ext = extensionFromStoragePath(input.storagePath);
  return `${y}_${sanitizePart(input.fullName)}_${sanitizePart(input.companyName)}.${ext}`;
}
