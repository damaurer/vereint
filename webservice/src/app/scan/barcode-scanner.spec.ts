import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMERA_CONSTRAINTS, cameraScanner } from './barcode-scanner';

/** Kamera-Spur, deren `stop` sich prüfen lässt. */
function fakeStream() {
  const track = { stop: vi.fn() };
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track };
}

function fakeVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: HTMLMediaElement.HAVE_ENOUGH_DATA });
  video.play = vi.fn().mockResolvedValue(undefined);
  // jsdom kennt keine MediaStream-Objekte als Quelle.
  Object.defineProperty(video, 'srcObject', { value: null, writable: true });
  return video;
}

describe('cameraScanner', () => {
  const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  let getUserMedia: ReturnType<typeof vi.fn>;
  let track: { stop: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.useFakeTimers();
    const fake = fakeStream();
    track = fake.track;
    getUserMedia = vi.fn().mockResolvedValue(fake.stream);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
    if (originalMediaDevices)
      Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    else delete (navigator as { mediaDevices?: unknown }).mediaDevices;
  });

  it('fragt die Rückkamera in hoher Auflösung an, sonst sind Flaschen-Codes zu klein', () => {
    const video = CAMERA_CONSTRAINTS.video as MediaTrackConstraints;
    expect(video.facingMode).toEqual({ ideal: 'environment' });
    expect(video.width).toEqual({ ideal: 1920 });
    expect(video.height).toEqual({ ideal: 1080 });
  });

  it('liest mit dem eingebauten BarcodeDetector und gibt die Kamera beim Stoppen frei', async () => {
    const detect = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ rawValue: ' 4006381333931 ' }]);
    const formats: string[][] = [];
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = class {
      static getSupportedFormats = () => Promise.resolve(['qr_code', 'ean_13', 'ean_8']);
      constructor(options: { formats: string[] }) {
        formats.push(options.formats);
      }
      detect = detect;
    };
    const onCode = vi.fn();
    const video = fakeVideo();

    const handle = await cameraScanner.start(video, onCode);
    await vi.advanceTimersByTimeAsync(400);

    expect(getUserMedia).toHaveBeenCalledWith(CAMERA_CONSTRAINTS);
    expect(formats).toEqual([['ean_13', 'ean_8']]);
    expect(video.play).toHaveBeenCalled();
    expect(onCode).toHaveBeenCalledWith('4006381333931');

    handle.stop();
    expect(track.stop).toHaveBeenCalled();
    const calls = detect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(detect.mock.calls.length).toBe(calls);
  });

  it('meldet eine verweigerte Kamera an die Seite weiter', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('nein'), { name: 'NotAllowedError' }));
    await expect(cameraScanner.start(fakeVideo(), vi.fn())).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
  });

  it('gibt die Kamera frei, wenn das Abspielen scheitert', async () => {
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = class {
      static getSupportedFormats = () => Promise.resolve(['ean_13']);
      detect = vi.fn();
    };
    const video = fakeVideo();
    video.play = vi.fn().mockRejectedValue(new Error('kein Abspielen'));

    await expect(cameraScanner.start(video, vi.fn())).rejects.toThrow('kein Abspielen');
    expect(track.stop).toHaveBeenCalled();
  });
});
