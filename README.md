# Klang

A small (is what i expect) research project exploring how fast a phone and a laptop (or, in fact, any commodity hardware) can exchange data using only their speakers and microphones!

So , for now i'm starting with two high-pitched tones, one for 0 and one for 1, and a short message transmitted from one browser to another, much like [UltraModem](https://github.com/Ronen6999/UltraModem) by [Ronen](https://github.com/Ronen6999). It’s no longer maintained, but i wanna take the idea further and try to achieve the highest throughput possible with my hardware!

## Goals for now :

1. have a look at some recent research papers in this domain
2. achieve the milestone of 1kbps communication link (for context, ronen's project peaks out at 20bps(mathematically tho))
3. try it on a variety of hardware, and environments

This seems like an interesting rabbit hole to dive into, especially given the growing range of applications for ultrasonic communication. I'm curious to see how far I can push the limits of everyday hardware!!!

## Progress : 

- v0.1 : 2 tones , but now much faster, about 10bps before framing
- v0.2 : The two tones now hold for 50 ms each (shorted hold period for more bandwidth). That puts the raw rate at 20 bps. CRC-8 checksum implemented

## License

MIT
