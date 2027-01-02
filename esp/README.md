# appliance-panel

ESPHome firmware for the Elecrow CrowPanel ESP32 5.79" e-paper display
(792 × 272, mono). The panel fetches a pre-rendered PNG from karen every
30 minutes and draws it. All layout and logic lives in karen — this config
just pulls an image and puts it on screen.

## Setup

Requires ESPHome. Install with pipx rather than plain pip:

```bash
brew install pipx
pipx ensurepath
pipx install esphome
```

Create `secrets.yaml` in this directory (gitignored — see
`secrets.yaml.example`):

```yaml
wifi_ssid: "..."
wifi_password: "..."
panel_url: "https://<host>/panel.png"
api_key: "..."       # openssl rand -base64 32
ota_password: "..."
```

## Flashing over USB

Only needed for the first flash, or to recover a device that won't come up
on the network.

1. Connect the panel to the Mac with a **USB-C data cable** (charge-only
   cables will power the board but no serial port will appear).
2. Leave the **BAT connector empty**. With a battery attached, the USB serial
   port does not enumerate at all on macOS.
3. Confirm the port is visible:

   ```bash
   ls /dev/cu.*
   ```

   Look for `/dev/cu.usbserial-*`.

4. Flash:

   ```bash
   esphome run appliance-panel.yaml --device /dev/cu.usbserial-210
   ```

   Substitute the port from step 3.

If the upload can't sync, hold **BOOT**, tap **RESET**, release **BOOT**, and
run again.

The first build downloads the ESP-IDF toolchain and takes several minutes.
Subsequent builds are much faster.

## Flashing over the air

Merging a change to `esp/` into `master` deploys it: the Deploy Firmware
workflow asks a deployer service on the home server to build every config
that changed and flash it over Wi-Fi. The same service can flash a branch to
one device for testing before merging:

```bash
curl -N -X POST -H "Authorization: Bearer $TOKEN" \
  "$DEPLOYER_URL?ref=<branch>&device=<name>"
```

To flash from a laptop instead, once the device is on the network, drop the
`--device` flag:

```bash
esphome run appliance-panel.yaml
```

ESPHome finds it by hostname and pushes the firmware over Wi-Fi.

## Logs

The `api:` block enables ESPHome's native protocol, which streams logs over
the network:

```bash
esphome logs appliance-panel.yaml
```

This is the main debugging tool once the panel is mounted. Watch for:

- `online_image` download attempts and their result — a 404, a TLS failure or
  a size mismatch all show up here
- Display refresh messages from `crowpanel_epaper`
- Wi-Fi connection state

Over USB instead, if the device isn't reachable:

```bash
esphome logs appliance-panel.yaml --device /dev/cu.usbserial-210
```

`api:` also lets Home Assistant adopt the device, which exposes the panel's
diagnostics (uptime, Wi-Fi signal) as entities. Optional, but it gives a
second way to spot a panel that's silently stopped updating.

**Note:** if the device is *not* added to Home Assistant, `api:` reboots it
after 15 minutes with no client connected. Either adopt it in HA, or set
`reboot_timeout: 0s` under `api:`.

## Gotchas

- **GPIO7 gates the panel's power rail.** The `on_boot` block driving
  `epd_power` high is required — without it the screen stays blank and it
  looks identical to a wrong pin mapping.
- **The PNG must be exactly 792 × 272, 1-bit, no alpha.** `online_image`
  does not scale.
- **E-ink holds its last image.** A blank or stale screen after a flash
  usually means no successful download has happened yet, not a display fault.
  Check the logs.
- **If the image renders inverted**, flip `invert_colors` in the display
  block rather than changing karen's renderer.
- Build warnings from the `crowpanel_epaper` external component (`%u` vs
  `%lu` format strings) are cosmetic and can be ignored.
# voice-pe

ESPHome firmware for the Home Assistant Voice Preview Edition. It's the
official firmware, pulled in at a pinned release, plus the `alexa` wake word
model and this house's Wi-Fi, API key and OTA password. The same firmware
goes on every unit: `name_add_mac_suffix` (from the official config) gives
each one its own hostname, `voice-pe-<last 6 of MAC>.local`.

Add to `secrets.yaml` (`wifi_ssid`, `wifi_password` and `ota_password` are
shared with the panel):

```yaml
voice_pe_api_key: "..."   # openssl rand -base64 32
```

[esphome-voice-http-proxy](https://github.com/mattlunn/esphome-voice-http-proxy) connects with the same key, as its `ENCRYPTION_KEY`.

## Flashing

The first flash is over USB-C, with a data cable:

```bash
esphome run voice-pe.yaml --device /dev/cu.usbmodem*
```

After that it's on Wi-Fi, so drop `--device`.

## Updating

Bump the `@26.9.0` tag in `packages` to a newer
[release](https://github.com/esphome/home-assistant-voice-pe/releases) and
flash again. The `alexa` model has no entry in the official config's
sensitivity script, so its cutoff is set by `probability_cutoff` in
`voice-pe.yaml`, whatever the device's "Wake word sensitivity" is set to.

# satellite1

ESPHome firmware for the FutureProofHomes Satellite1. Like the Voice PE's, it's
the official firmware at a pinned release plus the `alexa` wake word model and
this house's Wi-Fi, API key and OTA password. It uses the same secrets as
`voice-pe.yaml`, and each unit is `satellite1-<last 6 of MAC>.local`.

## Flashing

No USB needed. The factory firmware accepts updates over the air without a
password, so the deployer can do the first flash too:

1. Power it from the **CORE/ESP** USB-C port. White sparkling LEDs mean it's
   waiting for Wi-Fi.
2. Open <https://www.improv-wifi.com> in Chrome or Edge (not on iOS), connect
   over BLE, press the right-hand button on the device to authorise, and enter
   the Wi-Fi details.
3. Add its IP address to the deployer's `DEVICES`, then flash it as above.

## Updating

Bump `ref` in `packages` to a newer
[release](https://github.com/FutureProofHomes/Satellite1-ESPHome/releases) and
flash again. Check which ESPHome version its release notes ask for: its audio
components track ESPHome's internals, so v0.3.0 only builds on 2026.10, and
the deployer is held there to match.
