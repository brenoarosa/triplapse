import type { WebCodecsCapability } from '@/types/render';

const CANDIDATE_H264_CODECS = [
  'avc1.640033', // High Profile Level 5.1 (1080p60+)
  'avc1.640032', // High Profile Level 5.0 (1080p60)
  'avc1.64002a', // High Profile Level 4.2 (1080p60)
  'avc1.640028', // High Profile Level 4.0 (1080p30)
  'avc1.4d002a', // Main Profile Level 4.2 (1080p60)
  'avc1.4d0028', // Main Profile Level 4.0
  'avc1.42002a', // Baseline Profile Level 4.2
  'avc1.420028', // Baseline Profile Level 4.0
  'avc1.64001f', // High Profile Level 3.1 (720p)
  'avc1.42001f', // Baseline Profile Level 3.1 (720p)
];

/**
 * Probe browser WebCodecs H.264 VideoEncoder support for the requested dimensions.
 */
export async function probeWebCodecsH264(
  width: number,
  height: number,
  bitrate: number,
  fps = 30
): Promise<WebCodecsCapability> {
  if (typeof window === 'undefined') {
    return { supported: false, reason: 'Export is only available in a browser environment.' };
  }
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return {
      supported: false,
      reason:
        'This browser does not support WebCodecs VideoEncoder. Please use Chrome, Edge, Safari 16.4+, or Firefox 130+.',
    };
  }

  for (const codec of CANDIDATE_H264_CODECS) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: 'avc' },
      });
      if (support.supported) {
        return { supported: true, codec };
      }
    } catch {
      // Try next profile
    }
  }

  return {
    supported: false,
    reason:
      'No supported H.264 encoder profile was found for this resolution. Try switching to 720p Fast Export or updating your browser.',
  };
}
