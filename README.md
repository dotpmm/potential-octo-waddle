# Klang

A small (is what i expect) research project exploring how fast a phone and a laptop (or, in fact, any commodity hardware) can exchange data using only their speakers and microphones!

So , for now i'm starting with two high-pitched tones, one for 0 and one for 1, and a short message transmitted from one browser to another, much like [UltraModem](https://github.com/Ronen6999/UltraModem) by [Ronen](https://github.com/Ronen6999). It’s no longer maintained, but i wanna take the idea further and try to achieve the highest throughput possible with my hardware!

## Goals for now :

1. have a look at some recent research papers in this domain
2. achieve the milestone of 1kbps communication link (for context, ronen's project peaks out at 20bps(mathematically tho))
3. try it on a variety of hardware, and environments

This seems like an interesting rabbit hole to dive into, especially given the growing range of applications for ultrasonic communication. I'm curious to see how far I can push the limits of everyday hardware!!!

## v0.3 change log

- switched from simple FSK to OFDM

  binary FSK (frequency-shift keying) is just a fancy name for what we were doing with 18.5 kHz as 0 and 19.5 kHz as 1. and OFDM (orthogonal frequency-division multiplexing) is the newer, brutal approach we are taking. basically, we went from choosing between 2 tones to send one bit at a time to using 48 tones to carry bits in parallel

  the frequencies now span roughly from 6 to 8.2 kHz. the original 18.05 to 20.25 kHz band was too easy for the audio path to filter out, so this version uses audible tones. they're spaced so that the receiver can separate them with a calculation called an FFT (Fast Fourier Transform)(flashbacks), which takes a whole block of sound and figures out how strong each tone is and how its wave is aligned, crazy math

  this whole thing bumps our raw rate from 20 bps to a whopping 1,800 bps. but again... that's the theoretical rate before packet overhead, including the chirp, reference block, header, checksum, and padding. ill come back and update this once i test it on real hardware

- bits encoded by flipping waves

  so now, instead of using a different pitch for 0 and 1, we use a change in the wave itself. for each frequency, the receiver compares the wave with that same frequency in the previous block. if its alignment, aka its phase, stays the same, that means 0. if it flips by half a cycle, that means 1.

- a new way to find messages and check their integrity

  a short rising chirp gives the receiver a start marker. then a reference block gives it something to compare the first data-bearing block against. the header tells it the packet type and length, and the message itself gets a CRC-32 checksum. we also bumped the maximum message size from 64 to 512 bytes

  the payload now uses Hamming error correction. four carriers out of every twelve carry parity bits, so each block carries four payload bytes instead of six. that gives up to 1,200 payload bit/s before framing and the CRC. 


## Progress : 

- v0.1 : 2 tones , but now much faster, about 10bps before framing
- v0.2 : The two tones now hold for 50 ms each (shorted hold period for more bandwidth). That puts the raw rate at 20 bps. CRC-8 checksum implemented
- v0.3 : whisprr 

## License

MIT
