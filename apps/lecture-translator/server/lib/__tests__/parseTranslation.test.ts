import { describe, expect, it } from 'vitest'
import { parseTranslationResponse } from '../parseTranslation.js'

describe('parseTranslationResponse', () => {
    it('解析干净 JSON', () => {
        const map = parseTranslationResponse('{"12": "今天讲梯度下降", "13": "以及为什么它是主力"}')
        expect(map).toEqual({ '12': '今天讲梯度下降', '13': '以及为什么它是主力' })
    })

    it('剥离 markdown 代码块围栏', () => {
        const map = parseTranslationResponse('```json\n{"1": "你好"}\n```')
        expect(map).toEqual({ '1': '你好' })
    })

    it('从前后缀文本中提取 JSON', () => {
        const map = parseTranslationResponse('好的,以下是翻译结果:\n{"1": "第一行"}\n希望有帮助')
        expect(map).toEqual({ '1': '第一行' })
    })

    it('截断 JSON 走 best-effort 解析', () => {
        // best-effort 会把截断的字符串值当作完整值救回
        const map = parseTranslationResponse('{"1": "完整行", "2": "被截断')
        expect(map).toEqual({ '1': '完整行', '2': '被截断' })
    })

    it('正则兜底提取无引号键', () => {
        const map = parseTranslationResponse('1: "第一行", 2: "第二行"')
        expect(map).toEqual({ '1': '第一行', '2': '第二行' })
    })

    it('数值键归一化为字符串', () => {
        const map = parseTranslationResponse('{1: "数值键"}')
        expect(map).toEqual({ '1': '数值键' })
    })

    it('完全无法解析返回 null', () => {
        expect(parseTranslationResponse('抱歉,我无法翻译。')).toBeNull()
        expect(parseTranslationResponse('')).toBeNull()
    })
})
