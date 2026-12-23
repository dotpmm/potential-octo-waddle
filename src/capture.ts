/*

collects microphone samples in short batches so the receiver can listen between renders,
NOISE WILL MESS THIS UPPPPPP

and i hate this,
http doesnt allow microphone , so like, if i wanna test
it between my phone and laptop , or maybe an another phone
then I MUST deploy it somewhere over https ...
making the prod and testing very slow :wiltr:

*/

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;

class Capture extends AudioWorkletProcessor {
  private batch = new Float32Array(2048);
  private used = 0;

  process(inputs: Float32Array[][]) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;

    for (const sample of channel) {
      this.batch[this.used++] = sample;
      if (this.used === this.batch.length) {
        this.port.postMessage(this.batch, [this.batch.buffer]);
        this.batch = new Float32Array(2048);
        this.used = 0;
      }
    }
    return true;
  }
}

registerProcessor("klang-capture", Capture);
