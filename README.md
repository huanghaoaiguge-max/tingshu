# 听书 · 离线人声电子书朗读器

打开网址就能用：https://huanghaoaiguge-max.github.io/tingshu/

导入 TXT / EPUB，逐句朗读原文，声音在手机本地合成（第一次需下载声音模型）。

## 用到的开源项目与模型
- 语音引擎：[k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（Apache-2.0），使用其官方编译的 WebAssembly 版本
- Kokoro v1.1 中文：[hexgrad/Kokoro-82M-v1.1-zh](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh)（Apache-2.0）
- 标贝女声：matcha-icefall-zh-baker，数据集来自标贝科技，仅限非商业使用
- 中英女声：matcha-icefall-zh-en（dengcunqin）
- 凡尘多音色：vits-zh-hf-fanchen-C

仅供个人听书使用。
