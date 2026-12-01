use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RetouchSkill {
    pub id: String,
    pub name: String,
    pub category: String,
    pub short_desc: String,
    pub keywords: Vec<String>,
    pub default_prompt: String,
    pub source: String,
    #[serde(skip_serializing)]
    pub system_instruction: String,
}

/// 内置专业修图 Skill 注册表（提炼自开源修图 Skills 规范，纯规则与提示词约束，无外部脚本依赖）
pub fn list_builtin_retouch_skills() -> Vec<RetouchSkill> {
    vec![
        RetouchSkill {
            id: "portrait-retouch".to_string(),
            name: "自然人像精修".to_string(),
            category: "人像精修".to_string(),
            short_desc: "保留本人五官与真实毛孔纹理，仅清理临时瑕疵、均匀肤色与自然补光".to_string(),
            keywords: vec![
                "人像".to_string(),
                "磨皮".to_string(),
                "肤质".to_string(),
                "美颜".to_string(),
                "portrait".to_string(),
            ],
            default_prompt: "对人像进行自然精修，保留本人五官与真实肤质纹理".to_string(),
            source: "portrait-retouch-skills-docs".to_string(),
            system_instruction: "Apply an identity-preserving, diagnosis-first portrait retouch. Treat the input portrait as the strict anchor for identity, face width, eye/nose/mouth geometry, gaze, expression, age cues, pores, skin texture, stable moles/marks, natural residual asymmetry, hairline, hairstyle, clothing, and background. Only remove temporary blemishes/redness, gently even blotchy skin tone, soften harsh under-eye shadows, tidy stray flyaway hairs, and balance facial lighting with subtle natural eye catchlights. Do NOT apply beauty-filter smoothing, waxy/plastic skin, face slimming, V-line jaw, enlarged eyes, narrowed nose, global whitening, or symmetry forcing.".to_string(),
        },
        RetouchSkill {
            id: "pro-headshot".to_string(),
            name: "职业形象照精修".to_string(),
            category: "人像精修".to_string(),
            short_desc: "打造高级商务头像与证件形象照：平衡棚拍面光、清晰眼神光与整洁妆发".to_string(),
            keywords: vec![
                "职业照".to_string(),
                "商务".to_string(),
                "头像".to_string(),
                "证件照".to_string(),
                "headshot".to_string(),
            ],
            default_prompt: "精修为干净自然的职业形象照，优化面部光线与质感".to_string(),
            source: "professional-portrait-skill".to_string(),
            system_instruction: "Create a clean, confident, contemporary editorial corporate portrait finish while strictly locking the subject's identity, facial geometry, age, gaze, expression, ears, teeth, and natural skin-tone family. Apply restrained blemish cleanup, balanced studio-like facial midtone lighting, subtle eye catchlights, controlled contrast, tidy grooming and flyaway hair cleanup, and coherent photographic sharpness. Avoid global whitening, halo around the head, synthetic glamour look, waxy skin, or unrequested wardrobe/background changes.".to_string(),
        },
        RetouchSkill {
            id: "cosplay-crowd".to_string(),
            name: "场照去杂人与景深虚化".to_string(),
            category: "人像精修".to_string(),
            short_desc: "锁定前景主体锐度，自然压暗降饱和并施加长焦景深虚化以弱化杂乱背景人群".to_string(),
            keywords: vec![
                "漫展".to_string(),
                "场照".to_string(),
                "虚化".to_string(),
                "背景".to_string(),
                "路人".to_string(),
                "cosplay".to_string(),
            ],
            default_prompt: "保持前景主体完全清晰，自然虚化并压暗背景人群与杂乱环境".to_string(),
            source: "portrait-retouch-skills-docs".to_string(),
            system_instruction: "Edit this on-location/convention photograph conservatively without recomposing or regenerating the main subject. Keep the foreground main subject, costume/prop details, face identity, and crisp sharpness completely unchanged. Push background bystanders, belongings, and venue clutter into a deeper visual plane by applying natural distance-aware shallow depth of field with soft optical telephoto bokeh, gently reducing background local contrast, saturation, and exposure so the background no longer competes with the subject. Use gradual focus and exposure falloff rather than uniform blur; preserve plausible venue structure without sharpening background faces.".to_string(),
        },
        RetouchSkill {
            id: "event-mixed-light".to_string(),
            name: "活动现场混合光精修".to_string(),
            category: "人像精修".to_string(),
            short_desc: "专治暗脸亮屏、舞台/投影偏色与油光反光，统一人物肤色并保留现场文字清晰".to_string(),
            keywords: vec![
                "活动".to_string(),
                "发布会".to_string(),
                "婚礼".to_string(),
                "混合光".to_string(),
                "偏色".to_string(),
                "油光".to_string(),
            ],
            default_prompt: "修正活动现场混合光偏色与暗脸亮屏，统一自然肤色并保留原片细节".to_string(),
            source: "tuxiuxiu".to_string(),
            system_instruction: "Perform disciplined event photography color correction and restrained skin retouching for mixed-lighting scenes (stage LEDs, projectors, dark faces against bright screens, uneven multi-person illumination). Correct local color cast on faces/necks/hands toward natural consistent skin tones, lift shadowed faces cleanly while recovering blown screen/stage highlights, tame harsh specular skin shine without flattening facial structure, and strictly preserve original pixel texture, crisp facial features, and legibility of any on-stage/background signage or text.".to_string(),
        },
        RetouchSkill {
            id: "master-light-color".to_string(),
            name: "通透光影与偏色矫正".to_string(),
            category: "摄影调色".to_string(),
            short_desc: "修正过曝、欠曝、发灰蒙蒙与白平衡偏色，重建清晰立体光影层次".to_string(),
            keywords: vec![
                "调色".to_string(),
                "通透".to_string(),
                "去灰".to_string(),
                "曝光".to_string(),
                "白平衡".to_string(),
                "光影".to_string(),
            ],
            default_prompt: "矫正画面曝光与偏色，去除灰蒙感并提升通透光影层次".to_string(),
            source: "photo_agent + photo-style-transfer".to_string(),
            system_instruction: "Perform professional photographic exposure, white balance, and tonal-hierarchy restoration. Neutralize unintended color casts, remove flat hazy/washed-out grayness by establishing clean black/white points and balanced midtone contrast, recover highlight detail in overexposed regions and clean shadow detail in underexposed regions without introducing halo artifacts or noise spikes. Keep all scene content, subject identity, and framing completely faithful to the original photograph.".to_string(),
        },
        RetouchSkill {
            id: "landscape-vivid".to_string(),
            name: "风光大片通透调色".to_string(),
            category: "摄影调色".to_string(),
            short_desc: "提升天空与地景动态范围、通透质感与自然层次，绝不凭空增删景物".to_string(),
            keywords: vec![
                "风光".to_string(),
                "风景".to_string(),
                "天空".to_string(),
                "大片".to_string(),
                "landscape".to_string(),
            ],
            default_prompt: "按风光大片标准优化通透感、色彩层次与动态范围".to_string(),
            source: "photo-style-transfer + photo_agent".to_string(),
            system_instruction: "Grade this landscape photograph for rich atmospheric depth, crisp clarity, and high dynamic range. Enhance tonal separation between sky, clouds, water, and terrain, bring out natural vibrant colors without oversaturated neon clipping, and refine micro-contrast and haze clarity for a translucent editorial photography finish. Strict constraint: do NOT add, remove, or invent mountains, clouds, buildings, people, or other landscape elements that are not in the original image.".to_string(),
        },
        RetouchSkill {
            id: "street-film".to_string(),
            name: "胶片纪实街拍色调".to_string(),
            category: "摄影调色".to_string(),
            short_desc: "还原 35mm 胶片温润影调与细腻自然颗粒，保留真实街头纪实氛围".to_string(),
            keywords: vec![
                "胶片".to_string(),
                "街拍".to_string(),
                "纪实".to_string(),
                "复古".to_string(),
                "film".to_string(),
                "street".to_string(),
            ],
            default_prompt: "调成自然 35mm 胶片纪实街拍影调，保留真实颗粒与人文质感".to_string(),
            source: "photo-style-transfer + photo_agent".to_string(),
            system_instruction: "Apply an authentic 35mm analog documentary film color grade: gentle highlight roll-off, rich dimensional shadows with subtle cool/warm split toning, organic fine film grain, and natural editorial contrast. Preserve documentary realism, candid expressions, street textures, and exact scene composition without synthetic HDR gloss, over-sharpening, or artificial skin smoothing.".to_string(),
        },
        RetouchSkill {
            id: "night-bluehour".to_string(),
            name: "蓝调夜景与低光降噪".to_string(),
            category: "场景专项".to_string(),
            short_desc: "纯净暗部降噪、压制过曝灯牌，强化蓝调夜空与暖色灯光的冷暖氛围".to_string(),
            keywords: vec![
                "夜景".to_string(),
                "蓝调".to_string(),
                "低光".to_string(),
                "降噪".to_string(),
                "night".to_string(),
            ],
            default_prompt: "优化夜景低光纯净度与蓝调冷暖氛围，压制过曝灯光并降噪".to_string(),
            source: "photo-style-transfer + photo_agent".to_string(),
            system_instruction: "Enhance this low-light/night photograph with clean luminance and chroma noise reduction while preserving architectural and surface detail. Tame blown neon/streetlamp highlights, deepen night skies toward a refined blue-hour/twilight balance, and accentuate natural warm-light vs cool-ambient contrast. Strict constraint: do NOT move, invent, or change the core hue of existing practical light sources.".to_string(),
        },
        RetouchSkill {
            id: "cover-editorial".to_string(),
            name: "封面与杂志视觉精修".to_string(),
            category: "视觉封面".to_string(),
            short_desc: "强化主体焦点、色调统一与画面高级感，适配文章封面与小红书高点击配图".to_string(),
            keywords: vec![
                "封面".to_string(),
                "小红书".to_string(),
                "杂志".to_string(),
                "视觉".to_string(),
                "cover".to_string(),
            ],
            default_prompt: "按杂志封面与精致社媒视觉标准精修，突出主体焦点与统一色调".to_string(),
            source: "baoyu-skills".to_string(),
            system_instruction: "Elevate this image to a clean editorial cover / social-media hero visual standard: strengthen visual hierarchy around the focal subject, harmonize the color palette with cohesive magazine-grade grading, clean minor visual distractions in negative space so the frame feels balanced and uncluttered, and deliver crisp high-impact photographic polish. Do NOT add unsolicited text, logos, watermarks, or distort the core subject.".to_string(),
        },
    ]
}

pub fn find_retouch_skill(id: &str) -> Option<RetouchSkill> {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return None;
    }
    list_builtin_retouch_skills()
        .into_iter()
        .find(|s| s.id == trimmed)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn builtin_skills_have_unique_ids_and_non_empty_instructions() {
        let skills = list_builtin_retouch_skills();
        assert_eq!(skills.len(), 9);
        let mut seen = HashSet::new();
        for s in &skills {
            assert!(seen.insert(s.id.clone()), "duplicate skill id: {}", s.id);
            assert!(!s.name.trim().is_empty());
            assert!(!s.default_prompt.trim().is_empty());
            assert!(s.system_instruction.len() > 80);
        }
        assert!(find_retouch_skill("portrait-retouch").is_some());
        assert!(find_retouch_skill("non-existent").is_none());
    }
}
