import { supabase } from "./supabase";
import { downloadName } from "./documents";

const LINK_SECONDS = 60;

/**
 * Opens or downloads a document through a link that runs out in a minute.
 * Storage makes the link only if the row rules let this person see the
 * document. The window opens straight away so the browser doesn't block it.
 */
export async function openDocument(doc: { title: string; file_path: string }, action: "view" | "download"): Promise<string | null> {
  const win = action === "view" ? window.open("about:blank", "_blank") : null;
  const { data, error } = await supabase.storage.from("documents").createSignedUrl(
    doc.file_path, LINK_SECONDS, action === "download" ? { download: downloadName(doc.title, doc.file_path) } : undefined);
  if (error || !data) {
    win?.close();
    return "That document can't be opened just now. Try again in a minute.";
  }
  if (action === "view") {
    if (win) win.location.href = data.signedUrl;
    else window.location.href = data.signedUrl;
  } else {
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
  }
  return null;
}
