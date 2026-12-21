/**
 * 复音分配器：每次敲击都先得到一个新声部；满额时抢占最老的声部，绝不丢新敲击。
 */
export class VoiceAllocator {
  constructor(maxVoices = 64) {
    this.maxVoices = Math.max(1, Math.trunc(maxVoices));
    this.active = [];
    this.sequence = 0;
  }

  allocate(startedAt = 0) {
    let stolenVoiceId = null;
    if (this.active.length >= this.maxVoices) {
      stolenVoiceId = this.active.shift().id;
    }
    const voice = { id: ++this.sequence, startedAt };
    this.active.push(voice);
    return { id: voice.id, stolenVoiceId, activeVoices: this.active.length };
  }

  release(id) {
    const index = this.active.findIndex((voice) => voice.id === id);
    if (index >= 0) this.active.splice(index, 1);
  }

  clear() {
    this.active = [];
  }

  get activeCount() {
    return this.active.length;
  }
}
