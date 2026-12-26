"use client";
import * as React from "react";
import { CameraOff } from "lucide-react";

type Detector = { detect(src: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorCtor = { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };
const FORMATS = ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "itf", "qr_code"];
/** the same code again this soon is the same scan, still in front of the camera */
const REPEAT_MS = 2500;

/**
 * Reads barcodes with the phone's camera: the browser's own reader where there is one (Chrome on
 * Android), otherwise a reader in the page (Safari on iPhone). Calls onCode once per new code.
 * The camera needs HTTPS, which the Cloudflare address gives.
 */
export function BarcodeScanner({ onCode, paused = false }: { onCode: (code: string) => void; paused?: boolean }) {
  const video = React.useRef<HTMLVideoElement>(null);
  const [state, setState] = React.useState<"starting" | "running" | "denied" | "none" | "error" | "insecure">("starting");
  const [attempt, setAttempt] = React.useState(0);
  const last = React.useRef({ code: "", at: 0 });
  const pausedRef = React.useRef(paused);
  const cb = React.useRef(onCode);
  React.useEffect(() => { pausedRef.current = paused; cb.current = onCode; });

  React.useEffect(() => {
    let stopped = false, stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | null = null;
    let controls: { stop(): void } | null = null;
    const found = (code: string) => {
      const now = Date.now();
      if (stopped || pausedRef.current || !code) return;
      if (code === last.current.code && now - last.current.at < REPEAT_MS) { last.current.at = now; return; }
      last.current = { code, at: now };
      navigator.vibrate?.(60);
      cb.current(code);
    };
    (async () => {
      // phones only lend the camera to https pages
      if (!window.isSecureContext) return setState("insecure");
      if (!navigator.mediaDevices?.getUserMedia) return setState("none");
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      } catch (e) {
        return setState((e as Error).name === "NotAllowedError" ? "denied" : (e as Error).name === "NotFoundError" ? "none" : "error");
      }
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      const v = video.current!;
      v.srcObject = stream;
      await v.play().catch(() => {});
      setState("running");
      const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      const supported = Native ? await Native.getSupportedFormats().catch(() => [] as string[]) : [];
      if (Native && supported.includes("code_128") && supported.includes("ean_13")) {
        const d = new Native({ formats: FORMATS.filter((f) => supported.includes(f)) });
        const tick = async () => {
          if (stopped) return;
          try { for (const r of await d.detect(v)) found(r.rawValue.trim()); } catch { /* a frame that couldn't be read */ }
          timer = setTimeout(tick, 120);
        };
        void tick();
      } else {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const { BarcodeFormat, DecodeHintType } = await import("@zxing/library");
        const hints = new Map<number, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE]]]);
        if (stopped) return;
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        controls = await reader.decodeFromVideoElement(v, (r) => { if (r) found(r.getText().trim()); });
        if (stopped) controls.stop();
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      controls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [attempt]);

  const message = {
    denied: "Your phone said no to the camera for this site.",
    none: "There’s no camera here. Type the code below, or use a barcode scanner.",
    error: "The camera couldn’t start. Close other apps using it and try again, or type the code below.",
    insecure: "The camera only works when Levelstone is opened at its https:// address. Open it that way, or type the code below.",
  } as const;
  const retry = () => { setState("starting"); setAttempt((a) => a + 1); };
  return (
    <div className="relative aspect-[4/3] min-h-64 w-full overflow-hidden rounded-lg bg-fg">
      <video ref={video} muted playsInline aria-label="Camera view for scanning barcodes" className={state === "running" ? "size-full object-cover" : "hidden"} />
      {state === "running" && (
        <div aria-hidden className="pointer-events-none absolute inset-x-[12%] top-1/2 h-1/3 -translate-y-1/2 rounded-md border-2 border-bg/90 shadow-[0_0_0_9999px_rgb(0_0_0/0.25)]" />
      )}
      {state === "starting" && <p className="absolute inset-0 grid place-items-center text-sm text-bg">Starting the camera…</p>}
      {state in message && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-bg">
          <CameraOff aria-hidden className="size-6" />
          <p>{message[state as keyof typeof message]}</p>
          {state === "denied" && (
            <ul className="flex flex-col gap-1 text-left text-xs text-bg/85">
              <li><b>iPhone:</b> tap <b>aA</b> (or the page icon) in the address bar, then Website Settings → Camera → Allow.</li>
              <li><b>Android:</b> tap the icon left of the address, then Permissions → Camera → Allow.</li>
              <li>From the home-screen icon: open Levelstone in Safari or Chrome once and allow it there.</li>
            </ul>
          )}
          {(state === "denied" || state === "error") && (
            <button type="button" onClick={retry} className="mt-1 rounded-md bg-bg px-3 py-1.5 text-sm font-semibold text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">Try again</button>
          )}
        </div>
      )}
      {paused && state === "running" && <p className="absolute inset-x-0 bottom-0 bg-fg/70 p-2 text-center text-xs text-bg">Paused</p>}
    </div>
  );
}
