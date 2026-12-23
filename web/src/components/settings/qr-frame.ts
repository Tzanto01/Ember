const maxSide = 640;

/**
 * A reader for the QR code in a video's current frame: draws the frame, scaled down, to a canvas and decodes it with
 * jsQR, which loads as its own chunk on first use. The reader returns null while no frame is ready or no code is found.
 */
export async function frameReader(): Promise<(video: HTMLVideoElement) => string | null> {
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D canvas for the camera frames.');
  return (video) => {
    if (video.readyState < video.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return null;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    canvas.width = width;
    canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    return jsQR(image.data, width, height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}
