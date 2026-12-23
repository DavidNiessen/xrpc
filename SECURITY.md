# Security

## Report a problem

Please do not open an issue. Use [Report a vulnerability](https://github.com/DavidNiessen/xrpc/security/advisories/new) instead, which only the maintainers can read.

Say what an attacker needs, what they get, and how it can be reproduced. A plugin or a file that shows it helps the most. We aim to answer within a week. Once a fix is out, the advisory is published with your name, if you like.

## Versions

Only the latest release gets fixes. The app updates itself once you agree.

## What matters most

xrpc runs code by strangers next to an app you are signed in to. These are the promises that it must keep:

- **Plugins stay in their sandbox.** They have no access to files, programs or the network beyond the `permissions` in their manifest that the user has approved. Reaching another host, an address in the local network without approval, a picture from a host that is not on the list, or anything outside of the runtime is a vulnerability.
- **Nothing is installed or allowed without a click.** Links with `xrpc://`, dropped files and marketplaces only ever open a review. An update that wants more permissions waits.
- **Secrets stay secret.** API keys are kept in the keychain of the system and are given only to the plugin they belong to. They must not appear in logs, exports, backups or the interface, and another plugin under the same id does not inherit them.
- **Packages are what they claim to be.** Their checksums come from the marketplace, and unpacking one must not write outside of its folder.
- **Updates come from here.** The updater accepts only files that are signed with the key of this project.
- **Foreign files ask first.** A backup must not send saved keys to another server, and a style sheet must not load anything from outside.
- **Foreign content is only content.** Names, descriptions, READMEs and pictures of plugins must not run code in the window.

Also worth a report: anything in the pipeline that would let a pull request reach the signing key or publish a release.

## What is not a vulnerability

- A plugin that shows something you did not want to show, within the permissions you gave it. That is a bug, or a reason to remove it from the marketplace. An issue is fine.
- Anything that needs control over the account of the user on the computer already.
- The question by Windows or macOS whether to open the installer. It has no paid certificate.
