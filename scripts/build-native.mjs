import { spawnSync } from "node:child_process";
import { mkdirSync, copyFileSync } from "node:fs";
import path from "node:path";
if (process.platform !== "win32")
  throw new Error(
    "Windows 原生辅助程序需要在 Windows 上使用 CMake 和 MSVC 构建",
  );
const build = path.resolve(".cache/native-windows");
// Optional portable toolchain for Windows hosts without Visual Studio.
// CI uses CMake + MSVC by default. Both paths run the same engine tests.
const llvm = process.env.MICMORE_LLVM_MINGW;
if (llvm) {
  if (process.arch !== "x64")
    throw new Error("LLVM-MinGW builds require x64 Windows");
  mkdirSync(build, { recursive: true });
  const compiler = path.resolve(llvm, "bin/x86_64-w64-mingw32-clang++.exe");
  const flags = [
    "-std=c++20",
    "-O2",
    "-Wall",
    "-Wextra",
    "-DNDEBUG",
    "-static",
    "-s",
    "-Wl,--no-insert-timestamp",
    "-ffile-prefix-map=" + process.cwd() + "=.",
  ];
  function run(file, args) {
    const result = spawnSync(file, args, { stdio: "inherit" });
    if (result.error || result.status !== 0)
      throw result.error || new Error("Native build or tests failed");
  }
  const testPath = path.join(build, "shortcut-engine-test.exe");
  run(compiler, [...flags, "native/windows/engine-test.cpp", "-o", testPath]);
  run(testPath, []);
  const helper = path.join(build, "micmore-native.exe");
  run(compiler, [
    ...flags,
    "-DUNICODE",
    "-D_UNICODE",
    "-DWIN32_LEAN_AND_MEAN",
    "-DNOMINMAX",
    "native/windows/main.cpp",
    "-o",
    helper,
    "-luser32",
    "-lole32",
    "-loleaut32",
    "-luiautomationcore",
    "-ldwmapi",
    "-luuid",
  ]);
  mkdirSync("resources/native", { recursive: true });
  copyFileSync(helper, "resources/native/micmore-native.exe");
  console.log("Built micmore-native.exe with LLVM-MinGW. Engine tests passed.");
  process.exit(0);
}
for (const args of [
  ["-S", "native/windows", "-B", build, "-A", "x64"],
  ["--build", build, "--config", "Release"],
]) {
  const result = spawnSync("cmake", args, { stdio: "inherit" });
  if (result.error || result.status)
    throw result.error || new Error("原生输入程序构建失败");
}
const test = spawnSync(
  "ctest",
  ["--test-dir", build, "-C", "Release", "--output-on-failure"],
  { stdio: "inherit" },
);
if (test.error || test.status)
  throw test.error || new Error("原生输入测试失败");
mkdirSync("resources/native", { recursive: true });
copyFileSync(
  path.join(build, "Release/micmore-native.exe"),
  "resources/native/micmore-native.exe",
);
