# GitHub

Shows the latest thing you did in public on GitHub: a push, a pull request, a review, a release and
more. Viewers get a button that opens the repository.

## Setup

1. Enter your **GitHub user name**.
2. Do something in a public repository, or wait: activity of the last 24 hours shows up right away.

### Optional: a token

Without a token, GitHub allows 60 requests per hour for everyone on your internet connection. The
plugin stays below that and looks every three minutes. With a token it looks every minute.

1. Open [New fine-grained token](https://github.com/settings/personal-access-tokens/new).
2. Give it a name and an expiry date. Leave the repository access on **Public repositories** and add
   no permissions.
3. Press **Generate token** and paste the result into **Token**.

## Privacy

Every request goes to `api.github.com` and contains your user name and, if you set one, the token.
The token is kept in the keychain of your system.

The plugin only asks for public activity, so private repositories never show up, even with a token.
To keep a public one off your profile, add it to **Repositories to hide**.

## Good to know

- GitHub publishes activity with a delay of 30 seconds up to six hours. The plugin cannot be faster
  than that.
- GitHub leaves out the titles of many pull requests. The line is then missing.
- Commit messages are not shown because GitHub no longer sends them in this list.
