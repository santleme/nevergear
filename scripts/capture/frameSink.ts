export function createFrameSink(source: HTMLCanvasElement): {
  capture(): void;
  drain(): string[];
  readonly size: number;
} {
  const copy = document.createElement('canvas');
  const context = copy.getContext('2d', { alpha: false });
  if (!context) throw new Error('Could not create the 2D canvas used for frame readback');
  const queue: string[] = [];

  return {
    capture(): void {
      if (copy.width !== source.width) copy.width = source.width;
      if (copy.height !== source.height) copy.height = source.height;
      context.drawImage(source, 0, 0);
      queue.push(copy.toDataURL('image/png'));
    },
    drain(): string[] {
      return queue.splice(0, queue.length);
    },
    get size(): number {
      return queue.length;
    },
  };
}
