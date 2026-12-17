import { useEffect, useState } from "react";
import QRCode from "qrcode";

/**
 * A one-time link to choose a password, shown as a QR code for the person to
 * scan with their phone. Nothing is emailed. The link is never stored here:
 * closing this hides it for good, and a new one can be made at any time.
 */
export function SetupLink({ name, reset, tokenHash, onClose }: {
  name: string; reset: boolean; tokenHash: string; onClose: () => void;
}) {
  const link = `${window.location.origin}/set-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery${reset ? "" : "&setup=1"}`;
  const [svg, setSvg] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#15171C", light: "#FFFFFF" } })
      .then(setSvg).catch(() => setSvg(""));
  }, [link]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="setup-link" role="region" aria-label={`${reset ? "Reset" : "Set-up"} link for ${name}`}>
      <div className="qr" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="setup-link-text">
        <strong>{name}: scan this with your phone's camera</strong>
        <p className="small">
          It opens the portal so they can {reset ? "choose a new password" : "choose their password"}. It works once, for 24 hours, and making a new one cancels this one.
          Only show or give it to {name}: anyone with it can set the password.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={() => void copy()}>{copied ? "Link copied" : "Copy link"}</button>
          <button type="button" className="btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
