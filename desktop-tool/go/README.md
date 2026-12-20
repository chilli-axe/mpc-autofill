# MPC Autofill for Go

Build from this directory with Go 1.21.4 or later. A current Go release is recommended.

```sh
go test ./...
go vet ./...
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/autofill .
./bin/autofill --directory ..
```

On Windows use `go build -trimpath -ldflags="-s -w" -o bin/autofill.exe .`.
Run `go test -race ./...` on a supported host with a C compiler. Tests use the XML and image fixtures in `../tests` and simulated HTTP and browser responses. They make no live orders.

## Running an order

Place the executable next to your XML files for the interactive defaults, or specify the folder with `-d`. For example, from this directory run a guest order with

```sh
go run . -d .. --no-auto-save
```

Choose files by number, then select new, append or continue for each project. Compatible orders are combined by default. Use `--no-combine-orders` to keep them separate. For more than 612 cards, accept automatic splitting or enter comma-separated project sizes.

Autosave is enabled by default. For autosave, append or continue, sign in through an installed Chrome, Edge or Brave browser. Use `--browser brave` or `--binary-location` to override discovery. Rod connects to a temporary browser profile. Keep the tab open until you have reviewed the project. A guest order opens its review link in the default browser. Anyone with the review link can edit the project.

Only use trusted XML orders. They can reference local PNG and JPEG files by path. Relative paths resolve from the selected folder. Remote IDs use the MPC Autofill CDN, including IDs labelled Google Drive in XML. No Google credentials are required. The tool checks local files and the cards cache first. Optimised downloads go to `cards/800dpi-q95/` by default. Use `--max-dpi` and `--jpeg-quality` to change those settings, or `--no-image-post-processing` to request the full image without transformation parameters and cache it in `cards/original/`. Check warnings for skipped images.

Use `--help` for all options. Sleep prevention uses systemd-inhibit on Linux, caffeinate on macOS and SetThreadExecutionState on Windows. Use `--allowsleep` to disable it.
