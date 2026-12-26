# MPC Autofill Desktop Tool

Our docs are available in the repo's [Wiki](https://github.com/chilli-axe/mpc-autofill/wiki/Desktop-Tool).

## Safari on macOS

1. Run `safaridriver --enable` once in Terminal and approve the macOS prompt. You can turn off **Allow remote automation** later in Safari’s Developer settings.
2. Save your work and quit Safari with **Command-Q**. Choose Safari when prompted or run `python autofill.py --browser safari` from the desktop tool directory. Safari handles one project per run.
3. Answer prompts in Terminal. Leave Safari alone until review. If you click the window early, choose **Continue Session**.
4. At review, click inside Safari and choose **Stop Session**. Check and save your project before pressing Enter in Terminal.

### Saved projects on MakePlayingCards

New projects don’t require a login by default. Add `--auto-save` to save after every five changed images and at the end of each face.

To edit a saved project, choose **Add more cards** to append or **Continue editing** to resize and replace cards. Select the project in Terminal and confirm.

Safari uses a separate session. For editing or auto-save, enter your MPC email and password in Terminal when prompted. The password is hidden. Google sign-in, extra verification challenges and PrinterStudio accounts aren’t supported in Safari.
