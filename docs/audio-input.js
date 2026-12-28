import { frameSize } from './tuner-core.js';

/**
 * Capture du micro. Tout reste en mémoire vive, sur l'appareil : une trame glissante d'environ
 * 85 ms, écrasée en continu. Rien n'est enregistré ni transmis.
 */
export class AudioInput {
  /** onFrame(Float32Array) ; onStop() si iOS coupe la capture (appel, micro repris par une autre app). */
  constructor({ onFrame, onStop }) {
    this.onFrame = onFrame;
    this.onStop = onStop;
    this.generation = 0;
  }

  get sampleRate() { return this.context?.sampleRate ?? 48000; }

  /** Réglages réellement appliqués par le navigateur, à titre de diagnostic. */
  get trackSettings() { return this.stream?.getAudioTracks()[0]?.getSettings() ?? null; }

  /** Renvoie false si l'arrêt a été demandé pendant le démarrage. */
  async start() {
    this.stop();
    const generation = this.generation;
    // Les traitements vocaux déforment les notes tenues : demande explicite de signal brut.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    if (generation !== this.generation) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    this.stream = stream;
    try {
      // Contexte créé après l'accord du micro, à la fréquence native de la session audio.
      const context = new AudioContext({ latencyHint: 'interactive' });
      this.context = context;
      await context.audioWorklet.addModule('capture-worklet.js');
      if (generation !== this.generation) return false;

      const { frame, hop } = frameSize(context.sampleRate);
      const ring = new Float32Array(frame);
      let received = 0;
      const node = new AudioWorkletNode(context, 'capture', {
        numberOfOutputs: 1, processorOptions: { blockLength: hop },
      });
      node.port.onmessage = ({ data }) => {
        if (generation !== this.generation) return;
        ring.copyWithin(0, hop);
        ring.set(data, frame - hop);
        received += hop;
        if (received >= frame) this.onFrame(ring);
      };
      context.createMediaStreamSource(stream).connect(node);
      node.connect(context.destination); // sortie muette, nécessaire pour que le graphe soit calculé

      const lost = () => { if (generation === this.generation) { this.stop(); this.onStop(); } };
      stream.getAudioTracks()[0].addEventListener('ended', lost);

      // Sans geste de l'utilisateur, resume() peut rester en attente indéfiniment.
      await Promise.race([context.resume(), new Promise((r) => setTimeout(r, 1500))]);
      if (generation !== this.generation) return false;
      if (context.state !== 'running') throw new DOMException('Contexte audio suspendu', 'AudioSuspended');
      // « interrupted » (appel, Siri) ou « suspended » : l'interface propose de reprendre.
      context.addEventListener('statechange', () => { if (context.state !== 'running') lost(); });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.stop();
      throw error;
    }
  }

  stop() {
    this.generation++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.context?.close().catch(() => {});
    this.stream = this.context = null;
  }
}
