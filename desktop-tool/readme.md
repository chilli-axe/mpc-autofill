# MPC Autofill Desktop Tool

Our docs are available in the repo's [Wiki](https://github.com/chilli-axe/mpc-autofill/wiki/Desktop-Tool).

## Safari on macOS

Choose Safari at startup or pass `--browser safari`. For a guest project, use `--mode new --no-auto-save`. Safari opens the review page without any setup.

To auto-save, append or continue a MakePlayingCards project, use one project per run and a direct MPC email and password.

1. Run `safaridriver --enable` once in Terminal. You can also enable **Allow Remote Automation** in Safari’s Developer settings.
2. Quit Safari with **⌘Q** before starting the tool. Safari opens an isolated window for automation.
3. Leave that window untouched. Sign in through the terminal and confirm the saved project if prompted.
4. At review, click the Safari window and choose **Stop Session** to take control. Check both faces and save your project.
