import { InjectionToken } from '@angular/core';

/** Laufender Kamera-Scan; `stop()` gibt die Kamera wieder frei. */
export interface ScannerHandle {
  stop(): void;
}

/** Startet die Kamera im übergebenen Video-Element und meldet erkannte Codes. */
export interface BarcodeScanner {
  /** `true`, wenn der Browser überhaupt eine Kamera anbieten kann. */
  supported(): boolean;
  start(video: HTMLVideoElement, onCode: (code: string) => void): Promise<ScannerHandle>;
}

/**
 * Kamera-Anfrage für den Scan.
 *
 * Ohne Größenangabe liefern Handys meist nur 640 × 480 Pixel. Darin ist der
 * Strichcode einer Flasche aus normaler Entfernung kaum breiter als ein Strich
 * je Pixel und lässt sich praktisch nie lesen. Deshalb fragen wir nach Full HD;
 * der Browser nimmt das Nächstmögliche. Den Dauer-Autofokus kennen nicht alle
 * Browser; unter `advanced` stört er dort nicht.
 */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
  },
};

/** Pause zwischen zwei Erkennungsversuchen. */
const SCAN_INTERVAL_MS = 150;

/** So oft darf die native Erkennung scheitern, bevor ZXing übernimmt. */
const NATIVE_FAILURES_BEFORE_FALLBACK = 3;

/** Strichcodes auf Getränken (EAN/UPC), dazu Code 128 für eigene Etiketten. */
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

interface DetectedBarcode {
  rawValue: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

interface NativeBarcodeDetectorClass {
  new (options: { formats: string[] }): NativeBarcodeDetector;
  getSupportedFormats(): Promise<string[]>;
}

/**
 * Der eingebaute `BarcodeDetector` (Chrome auf Android, macOS, ChromeOS) liest
 * unscharfe und kleine Strichcodes deutlich besser als ZXing in JavaScript.
 * Safari und Firefox haben ihn nicht; dann `null`.
 */
async function nativeDetector(): Promise<NativeBarcodeDetector | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeBarcodeDetectorClass }).BarcodeDetector;
  if (typeof Detector !== 'function') return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = NATIVE_FORMATS.filter((format) => supported.includes(format));
    if (!formats.includes('ean_13')) return null;
    return new Detector({ formats });
  } catch {
    return null;
  }
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

/**
 * Liest mit dem eingebauten Detektor aus dem laufenden Video. Scheitert er
 * mehrmals hintereinander (manche Geräte melden ihn, können ihn aber nicht),
 * ruft er `fallback` auf und hört auf.
 */
async function scanNative(
  detector: NativeBarcodeDetector,
  stream: MediaStream,
  video: HTMLVideoElement,
  onCode: (code: string) => void,
  fallback: () => void,
): Promise<ScannerHandle> {
  video.muted = true;
  video.srcObject = stream;
  await video.play();

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  const loop = async () => {
    if (stopped) return;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      try {
        const [first] = await detector.detect(video);
        failures = 0;
        const code = first?.rawValue?.trim();
        if (code && !stopped) onCode(code);
      } catch {
        failures += 1;
        if (failures >= NATIVE_FAILURES_BEFORE_FALLBACK) {
          stopped = true;
          fallback();
          return;
        }
      }
    }
    if (!stopped) timer = setTimeout(loop, SCAN_INTERVAL_MS);
  };
  void loop();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/** Liest mit ZXing (läuft in jedem Browser, auch Safari auf dem iPhone). */
async function scanZxing(
  stream: MediaStream,
  video: HTMLVideoElement,
  onCode: (code: string) => void,
): Promise<ScannerHandle> {
  // Erst hier laden, damit ZXing nicht im Haupt-Bundle landet.
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128,
  ]);
  // Sucht gründlicher (mehr Zeilen, auch um 180° gedreht).
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new BrowserMultiFormatReader(hints, {
    delayBetweenScanAttempts: SCAN_INTERVAL_MS,
  });
  video.muted = true;
  const controls = await reader.decodeFromStream(stream, video, (result) => {
    if (result) onCode(result.getText());
  });
  return { stop: () => controls.stop() };
}

/**
 * Scanner für Getränke-Strichcodes: öffnet die Rückkamera in hoher Auflösung
 * und liest mit dem eingebauten `BarcodeDetector`, sonst mit ZXing.
 */
export const cameraScanner: BarcodeScanner = {
  supported(): boolean {
    return (
      typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
    );
  },

  async start(video, onCode) {
    const stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
    let current: ScannerHandle | null = null;
    let stopped = false;

    const startZxing = async () => {
      const handle = await scanZxing(stream, video, onCode);
      if (stopped) handle.stop();
      else current = handle;
    };

    try {
      const detector = await nativeDetector();
      if (detector) {
        current = await scanNative(detector, stream, video, onCode, () => {
          current = null;
          startZxing().catch(() => undefined);
        });
      } else {
        await startZxing();
      }
    } catch (error) {
      stopTracks(stream);
      throw error;
    }

    return {
      stop: () => {
        stopped = true;
        current?.stop();
        current = null;
        stopTracks(stream);
        video.srcObject = null;
      },
    };
  },
};

/** Austauschbar für Tests. */
export const BARCODE_SCANNER = new InjectionToken<BarcodeScanner>('BARCODE_SCANNER', {
  providedIn: 'root',
  factory: () => cameraScanner,
});
