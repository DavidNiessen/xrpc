interface Language {
  name: string;
  image: string;
}

const logo = (name: string) =>
  `https://cdn.jsdelivr.net/npm/programming-languages-logos@0.0.3/src/${name}/${name}_512x512.png`;
const emoji = (code: string) =>
  `https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/${code}.webp`;

export const defaultImage = emoji("1f4bb");
const atom = emoji("269b-fe0f");
const camel = emoji("1f42a");
const chart = emoji("1f4ca");
const chip = emoji("1f50c");
const crab = emoji("1f980");
const drop = emoji("1f4a7");
const files = emoji("1f5c3-fe0f");
const flask = emoji("1f9ea");
const gear = emoji("2699-fe0f");
const brain = emoji("1f9e0");
const page = emoji("1f4dd");
const paint = emoji("1f3a8");
const shell = emoji("1f41a");
const whale = emoji("1f433");
const zap = emoji("26a1");

/** Name, picture, extensions and complete file names. */
const table: [name: string, image: string, extensions: string, files?: string][] = [
  ["Ada", defaultImage, "adb ads"],
  ["Assembly", chip, "asm s nasm"],
  ["Astro", emoji("1f680"), "astro"],
  ["AutoHotkey", gear, "ahk"],
  ["Batch", shell, "bat cmd"],
  ["Bicep", emoji("1f4aa"), "bicep"],
  ["C", logo("c"), "c h"],
  ["C#", logo("csharp"), "cs csx"],
  ["C++", logo("cpp"), "cpp cc cxx hpp hh hxx ipp inl ino"],
  ["Clojure", brain, "clj cljs cljc edn"],
  ["CMake", gear, "cmake", "cmakelists.txt"],
  ["CoffeeScript", emoji("2615"), "coffee"],
  ["Common Lisp", brain, "lisp lsp cl"],
  ["Crystal", emoji("1f52e"), "cr"],
  ["CSS", paint, "css"],
  ["CSV", chart, "csv tsv"],
  ["CUDA", chip, "cu cuh"],
  ["D", defaultImage, "d"],
  ["Dart", emoji("1f3af"), "dart"],
  [
    "Docker",
    whale,
    "dockerfile",
    "dockerfile containerfile .dockerignore compose.yml compose.yaml",
  ],
  ["Elixir", drop, "ex exs heex leex"],
  ["Elm", emoji("1f333"), "elm"],
  ["Emacs Lisp", brain, "el"],
  ["Environment", gear, "env", ".env"],
  ["Erlang", emoji("260e-fe0f"), "erl hrl"],
  ["F#", defaultImage, "fs fsx fsi"],
  ["Fish", emoji("1f41f"), "fish"],
  ["Fortran", flask, "f f90 f95 f03 f08"],
  ["GDScript", emoji("1f3ae"), "gd"],
  ["Git", emoji("1f33f"), "", ".gitignore .gitattributes .gitmodules .gitconfig commit_editmsg"],
  ["Gleam", emoji("2728"), "gleam"],
  ["GLSL", paint, "glsl vert frag geom comp"],
  ["Go", logo("go"), "go", "go.mod go.sum go.work"],
  ["Gradle", emoji("1f418"), "gradle gradle.kts", "gradlew"],
  ["GraphQL", emoji("1f578-fe0f"), "graphql gql"],
  ["Groovy", emoji("1f3b8"), "groovy", "jenkinsfile"],
  ["Haskell", logo("haskell"), "hs lhs cabal"],
  ["HLSL", paint, "hlsl fx"],
  ["HTML", logo("html"), "html htm xhtml"],
  ["INI", gear, "ini cfg conf properties", ".editorconfig .npmrc"],
  ["Java", logo("java"), "java jsp"],
  ["JavaScript", logo("javascript"), "js mjs cjs"],
  ["JSON", files, "json jsonc json5 jsonl webmanifest"],
  ["Julia", flask, "jl"],
  ["Jupyter Notebook", chart, "ipynb"],
  ["Just", gear, "just", "justfile"],
  ["Kotlin", logo("kotlin"), "kt kts"],
  ["LaTeX", emoji("1f393"), "tex sty cls bib"],
  ["Less", paint, "less"],
  ["Liquid", drop, "liquid"],
  ["Lua", logo("lua"), "lua luau"],
  ["Make", gear, "mk mak", "makefile gnumakefile"],
  ["Markdown", page, "md mdx markdown"],
  ["MATLAB", chart, "mlx"],
  ["Nim", emoji("1f451"), "nim nims nimble"],
  ["Nix", emoji("2744-fe0f"), "nix", "flake.lock"],
  ["Objective-C", defaultImage, "m mm"],
  ["OCaml", camel, "ml mli"],
  ["Odin", zap, "odin"],
  ["Pascal", defaultImage, "pas pp dpr"],
  ["Perl", camel, "pl pm t"],
  ["PHP", logo("php"), "php phtml blade.php"],
  ["PowerShell", shell, "ps1 psm1 psd1"],
  ["Prisma", emoji("1f48e"), "prisma"],
  ["Prolog", brain, "prolog"],
  ["Protocol Buffers", files, "proto"],
  ["Pug", emoji("1f436"), "pug jade"],
  ["Python", logo("python"), "py pyi pyw pyx", "requirements.txt pipfile"],
  ["QML", paint, "qml"],
  ["R", logo("r"), "r rmd"],
  ["React", atom, "jsx tsx"],
  ["reStructuredText", page, "rst"],
  ["Ruby", logo("ruby"), "rb erb rake gemspec", "gemfile rakefile podfile fastfile"],
  ["Rust", crab, "rs", "cargo.lock"],
  ["Sass", paint, "scss sass"],
  ["Scala", emoji("1fa9c"), "scala sc sbt"],
  ["Scheme", brain, "scm ss rkt"],
  ["Shell", shell, "sh bash zsh ksh", ".bashrc .zshrc .profile .bash_profile .zshenv"],
  ["Solidity", emoji("1f4b0"), "sol"],
  ["SQL", files, "sql psql sqlite"],
  ["Stylus", paint, "styl"],
  ["Svelte", emoji("1f525"), "svelte"],
  ["SVG", paint, "svg"],
  ["Swift", logo("swift"), "swift"],
  ["Tcl", defaultImage, "tcl"],
  ["Terraform", emoji("1f30d"), "tf tfvars hcl"],
  ["Text", page, "txt log", "license copying authors codeowners"],
  ["TOML", gear, "toml"],
  ["TypeScript", logo("typescript"), "ts mts cts"],
  ["Typst", page, "typ"],
  ["Verilog", chip, "v sv svh"],
  ["VHDL", chip, "vhd vhdl"],
  ["Vim script", emoji("1f33f"), "vim", ".vimrc"],
  ["Visual Basic", defaultImage, "vb vbs bas"],
  ["Vue", emoji("1f49a"), "vue"],
  ["WebAssembly", chip, "wat wasm"],
  ["WGSL", paint, "wgsl"],
  ["XAML", paint, "xaml axaml"],
  ["XML", files, "xml xsd xsl plist csproj fsproj vbproj props targets resx"],
  ["YAML", gear, "yml yaml"],
  ["Zig", zap, "zig zon"],
];

const byExtension = new Map<string, Language>();
const byFile = new Map<string, Language>();
for (const [name, image, extensions, names] of table) {
  const language = { name, image };
  for (const extension of extensions.split(" ")) byExtension.set(extension, language);
  for (const file of names?.split(" ") ?? []) byFile.set(file, language);
}
byExtension.delete("");

export const languageCount = table.length;
export const languageImages = [...new Set(table.map(([, image]) => image))];

export function findLanguage(file: string): Language | null {
  const name = file.toLowerCase();
  const known = byFile.get(name) ?? (/^\.env\./.test(name) ? byFile.get(".env") : undefined);
  if (known) return known;
  const parts = name.split(".").slice(1);
  // The longest extension wins, so "x.gradle.kts" is Gradle and not Kotlin.
  for (let i = 0; i < parts.length; i++) {
    const language = byExtension.get(parts.slice(i).join("."));
    if (language) return language;
  }
  return null;
}

export function extensionOf(file: string): string {
  return /[^.]\.([^.\s]+)$/.exec(file)?.[1]?.toLowerCase() ?? "";
}
