fn main() {
    // A release is called by its version alone. Everything else says which build it is.
    println!("cargo::rerun-if-env-changed=XRPC_BUILD");
    let build = std::env::var("XRPC_BUILD").unwrap_or_else(|_| "dev".into());
    let build = match build.as_str() {
        "release" => "",
        commit => commit.get(..7).unwrap_or(commit),
    };
    println!("cargo::rustc-env=XRPC_BUILD_ID={build}");

    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("the build script of Tauri failed");
}
