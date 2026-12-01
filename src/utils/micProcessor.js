import { RnnoiseWorkletNode, loadRnnoise } from '@sapphi-red/web-noise-suppressor'
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'

// RNNoise only works at 48 kHz
const SAMPLE_RATE = 48000

// Routes a microphone stream through an AudioContext so RNNoise can be switched on and off without changing
// the output track; peers keep sending the same track and never need renegotiation or replaceTrack.
// Resolves to { stream, setEnabled, dispose }; rejects if the audio pipeline can't be set up.
export async function createMicProcessor(rawStream, enabled) {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    const source = context.createMediaStreamSource(rawStream)
    const destination = context.createMediaStreamDestination()

    await context.audioWorklet.addModule(rnnoiseWorkletUrl)
    const wasmBinary = await loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl })
    const denoiser = new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary })
    denoiser.connect(destination)

    const setEnabled = (on) => {
      source.disconnect()
      source.connect(on ? denoiser : destination)
    }
    setEnabled(enabled)

    const dispose = () => {
      denoiser.destroy()
      denoiser.disconnect()
      source.disconnect()
      context.close().catch(() => {})
    }
    return { stream: destination.stream, setEnabled, dispose }
  } catch (err) {
    context.close().catch(() => {})
    throw err
  }
}
