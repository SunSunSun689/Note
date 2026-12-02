#!/usr/bin/env python3
"""faster-whisper 转写脚本:stdout 输出 JSON-lines 进度,供 Node 服务端消费。

用法:
    python transcribe.py --audio in.m4a --model small --language en --out out.json

stdout 协议(每行一个 JSON):
    {"type": "log", "message": "..."}        # 提示信息(如模型下载中)
    {"type": "progress", "percent": 42}      # 转写进度 0-99
    {"type": "done", "segments": 206}        # 完成(结果已写入 --out 指向的文件)
"""

import argparse
import json
import sys


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--audio', required=True)
    parser.add_argument('--model', default='small')
    parser.add_argument('--language', default='en')
    parser.add_argument('--device', default='auto')
    parser.add_argument('--compute-type', default='auto')
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    emit({'type': 'log', 'message': f'加载 Whisper 模型 {args.model}(首次运行需下载,请耐心等待)…'})
    from faster_whisper import WhisperModel

    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)

    emit({'type': 'log', 'message': '模型加载完成,开始转写…'})
    segments_iter, info = model.transcribe(args.audio, language=args.language, vad_filter=True, beam_size=5)
    total = info.duration or 0

    segments = []
    for seg in segments_iter:
        text = seg.text.strip()
        if text:
            segments.append({'start': round(seg.start, 3), 'end': round(seg.end, 3), 'text': text})
        if total:
            percent = min(99, int(seg.end / total * 100))
            emit({'type': 'progress', 'percent': percent})

    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump({'segments': segments}, f, ensure_ascii=False)
    emit({'type': 'done', 'segments': len(segments)})


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # noqa: BLE001 - 出错信息回传 Node 端
        emit({'type': 'error', 'message': str(e)})
        sys.exit(1)
