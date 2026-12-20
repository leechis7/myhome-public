/**
 * 회의 녹음의 소리 모으기(MYH-294). 화면을 그리는 스레드가 아니라 소리 스레드에서 돈다 -
 * 화면이 바빠도 소리를 놓치지 않는다. 0.25초(16kHz 에서 4096개)씩 모아 화면 쪽으로 넘긴다.
 * at 은 그 덩어리가 찬 때 - 화면 쪽이 늦게 받아도 끊김으로 잘못 보지 않게 여기서 잰다
 */
const SIZE = 4096;

class MeetingRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(SIZE);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let i = 0;
    while (i < ch.length) {
      const take = Math.min(ch.length - i, SIZE - this.n);
      this.buf.set(ch.subarray(i, i + take), this.n);
      this.n += take;
      i += take;
      if (this.n === SIZE) {
        const samples = this.buf;
        this.port.postMessage({ samples, at: Date.now() }, [samples.buffer]);
        this.buf = new Float32Array(SIZE);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor("meeting-recorder", MeetingRecorder);
