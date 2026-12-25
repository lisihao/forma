# 活体故居的环境录音

雨天听到上海古钟公园的雨，天晴后换成杭州永福寺茶园的鸟鸣。第三轨是捷克林间风声，两套场景共用。原作者均在 Freesound 标注 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。以下按 2026-12-25 下载的站点公开高质量 MP3 预听文件记录来源，未使用原始 WAV。声源方位随视角变化，浏览器端使用立体声声像和增益渐变。

| 文件 | 来源与许可页 | 取段（秒） | 高通 / 增益 | Opus 目标码率 | 解码时长 | 字节 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `rain.opus` | [rasfrecci_w_donna，上海古钟公园](https://freesound.org/people/rasfrecci_w_donna/sounds/347014/) | 18–35 | 130 Hz / +16 dB | 80 kbps | 16 s | 162,510 |
| `birds.opus` | [feeshy，杭州永福寺茶园](https://freesound.org/people/feeshy/sounds/402824/) | 128–144 | 850 Hz / +17 dB | 56 kbps | 15 s | 107,335 |
| `wind.opus` | [NomadApe，捷克林间](https://freesound.org/people/NomadApe/sounds/444919/) | 66–81 | 120 Hz / +18 dB | 40 kbps | 14 s | 65,100 |

## 来源核对

| 站点预听文件 | SHA-256 |
| --- | --- |
| [上海雨声](https://cdn.freesound.org/previews/347/347014_6280432-hq.mp3) | `35c298240b0650b111d7a921b34d79b06f70eb3b4a2571fc2ddc12e7269b0c67` |
| [杭州鸟鸣](https://cdn.freesound.org/previews/402/402824_7118036-hq.mp3) | `b314ea2641880ed3d47ad6f25d041aeae820902542ff3ec3d42cfda59e7fa0ad` |
| [林间风声](https://cdn.freesound.org/previews/444/444919_8439257-hq.mp3) | `3fcce3415e2f8598e8c382157011c9cbd47c90b5677304f20fc9a30b7453cf91` |

杭州的完整素材有说话声。选段时在本机用 [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) 的 [ONNX 转换版](https://huggingface.co/zeropointnine/yamnet-onnx/tree/ac2ca3bd45d12ec1f19f1144205ea529b4e9dedf) 与 [Silero VAD](https://github.com/snakers4/silero-vad) 检查了候选段和最终 Opus。鸟鸣片段在 YAMNet 的 Bird 类平均输出为 0.754，Speech 类最高为 0.007。三段的 Speech 和 Music 类最高输出分别为 0.032 和 0.007，Silero 最高为 0.340。未做人工听审，自动筛查无法排除轻微背景声。两个检测模型只在制作时使用，不随应用分发。

## 重建与验证

运行 `node tools/habitat-recordings.mjs` 可重建录音。该可选工具需要 curl 与支持 libopus 的 FFmpeg。它先核对缓存，缺少源文件时从上表的固定地址下载并核对哈希。站点若替换预听版本，工具会停止。制作使用 FFmpeg 8.0.1，采样率 48 kHz，双声道输出。先滤去低频杂音并调整电平，再将开头一秒移至结尾，与尾段做等功率交叠。不同的循环长度让风声与雨声、鸟鸣错开。工具检查解码长度、静音和削波，三段全部通过后才写入应用。

运行 `node tools/habitat-audio-check.mjs` 可在 Chrome 里测量每段的完整解码、峰值和均方根，验证首次手势加载、连续开关、延迟挂起期间重新开启和释放。应用只在用户首次开启声音时创建音频上下文，关闭后淡出并挂起。音轨载入失败会显示错误，再次开启可以重试。离线 HTML 内含全部录音，不发起站外请求。
