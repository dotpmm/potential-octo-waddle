# Klang

A small (is what i expect) research project exploring how fast a phone and a laptop (or, in fact, any commodity hardware) can exchange data using only their speakers and microphones!

I'm starting with two high-pitched tones, one for 0 and one for 1, and a short message transmitted from one browser to another, much like [UltraModem](https://github.com/Ronen6999/UltraModem) by [Ronen](https://github.com/Ronen6999).

The first thing I want to measure is how many bits successfully make it through per second and how that changes as I move the devices farther apart.

I still need to go through a bunch of research papers and catch up on the latest developments in this field.

This seems like an interesting rabbit hole to dive into, especially given the growing range of applications for ultrasonic communication. I'm curious to see how far I can push the limits of everyday hardware!!!

## Try v0.1

Run `npm ci` and `npm run dev`, ill update this after the prod tests

YES, and about 10 bit/s before framing, fair for a v0.1
but gets lost if there is ANY disturbance, silent is MUSTTT

## License

MIT (will add in next commit)
