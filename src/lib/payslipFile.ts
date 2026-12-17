import { callFunction } from "./supabase";

/**
 * Opens a payslip or P60. The window is opened straight away (so the
 * browser doesn't block it), then pointed at a link that expires in a minute.
 */
export async function openPayslipFile(kind: "payslip" | "p60", id: string, action: "view" | "download"): Promise<string | null> {
  const win = action === "view" ? window.open("about:blank", "_blank") : null;
  try {
    const { url } = await callFunction<{ url: string }>("payslip-file", { kind, id, action });
    if (action === "view") {
      if (win) win.location.href = url;
      else window.location.href = url;
    } else {
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    }
    return null;
  } catch (e) {
    win?.close();
    return (e as Error).message || "That file can't be opened just now. Try again in a minute.";
  }
}
