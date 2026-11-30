/**
 * Opt-in (`?fotos`) small camera pictures kept beside the body points of a mistake clip, so whoever
 * debugs it can see what the player did instead of asking. In memory only until E, or the recovery button after a
 * lost camera, saves the clip.
 */
export interface Photo {
  /** Monotonic time when the current video image was copied into the diagnostic canvas. */
  timestampMs: number;
  /** Capture timestamp of the pose callback that caused this image sample. */
  poseTimestampMs?: number;
  jpeg: string;
}

const EVERY_MS = 200;
const KEEP_MS = 20_000;
const WIDTH = 240;

export class PhotoTrail {
  private photos: Photo[] = [];
  private canvas?: HTMLCanvasElement;

  /** Labels the image at callback time and preserves the pose frame time that triggered sampling. */
  add(sampledAtMs: number, video: HTMLVideoElement | null, poseTimestampMs?: number): void {
    const last = this.photos.at(-1)?.timestampMs ?? Number.NEGATIVE_INFINITY;
    if (!video?.videoWidth || sampledAtMs - last < EVERY_MS) return;
    this.canvas ??= document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = Math.round((WIDTH * video.videoHeight) / video.videoWidth);
    const context = this.canvas.getContext('2d');
    if (!context) return;
    context.drawImage(video, 0, 0, this.canvas.width, this.canvas.height);
    this.keep({
      timestampMs: sampledAtMs,
      ...(poseTimestampMs === undefined ? {} : { poseTimestampMs }),
      jpeg: this.canvas.toDataURL('image/jpeg', 0.6),
    });
  }

  keep(photo: Photo): void {
    this.photos.push(photo);
    const poseTime = photo.poseTimestampMs ?? photo.timestampMs;
    while (poseTime - (this.photos[0]!.poseTimestampMs ?? this.photos[0]!.timestampMs) > KEEP_MS) this.photos.shift();
  }

  /** Snapshot the rolling buffer so an async recording save cannot absorb later photos. */
  get all(): readonly Photo[] {
    return this.photos.map((photo) => ({ ...photo }));
  }

  clear(): void {
    this.photos = [];
  }
}
