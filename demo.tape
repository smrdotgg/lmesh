# Records a clip for X: `vhs demo.tape` (https://github.com/charmbracelet/vhs)
Output demo.mp4
Output demo.gif

Set Shell "bash"
Set FontSize 15
Set Width 1600
Set Height 900
Set Padding 0
Set Framerate 30

Hide
Type "clear && bun index.ts --truecolor --origin us-east-1"
Enter
Sleep 300ms
Show

Sleep 12s

Hide
Type "q"
