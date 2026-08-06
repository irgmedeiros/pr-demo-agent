Output docs/assets/pr-demo-agent.gif

Require node

Set Shell "bash"
Set FontSize 18
Set FontFamily "JetBrains Mono"
Set Width 1100
Set Height 650
Set Padding 20
Set Margin 16
Set MarginFill "#181825"
Set BorderRadius 10
Set Framerate 20
Set PlaybackSpeed 1.1
Set TypingSpeed 20ms
Set CursorBlink false
Set Theme "Catppuccin Mocha"

Hide
Type `ROOT="$PWD"; FIXTURE="/tmp/pr-demo-agent-meta-demo"; rm -rf "$FIXTURE"; bash "$ROOT/examples/meta-demo/prepare-fixture.sh" "$FIXTURE" "$ROOT"; export PATH="$FIXTURE/bin:$PATH"; export NODE_OPTIONS="--import=$FIXTURE/fixed-clock.mjs"; export PS1='$ '; cd "$FIXTURE"; clear`
Enter
Sleep 1s
Type "clear"
Enter
Sleep 500ms
Show

Type "pr-demo --help"
Enter
Wait+Screen /display help for command/
Sleep 800ms

Ctrl+L
Type "pr-demo init"
Enter
Wait+Screen /\.gitignore/
Sleep 500ms
Type "sed -n '1,18p' .pr-demo/config.yaml"
Enter
Wait+Screen /ffprobe: ffprobe/
Sleep 800ms

Ctrl+L
Type "pr-demo doctor"
Enter
Wait+Screen /PASS Configuration/
Sleep 800ms

Ctrl+L
Type "pr-demo record demo"
Enter
Wait+Screen /validation passed/
Sleep 800ms

Hide
Type `RUN_ID="$(basename .pr-demo/runs/*)"`
Enter
Show
Type `pr-demo preview "$RUN_ID"`
Enter
Wait+Screen /1\.25s\)/
Sleep 1.5s

Hide
Type `rm -rf "$FIXTURE"`
Enter
