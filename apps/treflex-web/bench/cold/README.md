# Cold open

Times how long a long thread takes to show its last prompt in headless Chrome, for any number of clients on one server: on its first click in a new browser, after a reload, and on a click after a reload. It also counts what each client receives from the server until 3 seconds after the text shows.

1. Set up a server, the clients' builds and the long thread as [the streaming benchmark](../stream/README.md) does. `vp preview` allows one build per project at a time, so a second needs `--bypass-lock`, and `--outDir` for an older build.
2. From `apps/treflex-web`, with a client whose name starts with `stock` opened by stock's addresses:

   ```bash
   node bench/cold/run.ts --runs 3 --origin stock=http://localhost:5795 --origin treflex=http://localhost:5796
   ```

`--throttle 4` slows the CPU four times. `--latency 100 --mbps 5` slows the network, which costs nothing on localhost. The bytes are the size of what arrives after decompression.
