import { naturalDialogue, spokenKorean, contextualDialogue } from './thai-dialogue.js';
// Shared by the PWA, the translation Worker and chapter jobs. Keep this module DOM-free.
// Genre knowledge: worked examples, term banks, post-translation checks, safe
// source-conditional fixes, genre detection and context budgets.
import { termInText, targetInThai, normalizeForMatch, simplifyHan } from './glossary-match.js';

const T = (sources, thai, opts = {}) => ({ source: sources, target: thai, ...opts });

const PERIOD_MODERN = [/ครับ|ค่ะ|(?<!โย|รา|อุท)คะ(?=$|[\s!?….,])|โอเค|ซอรี่|แต๊งกิ้ว|เบบี๋|โทรศัพท์|มือถือ/u, 'คำสมัยใหม่ในฉากย้อนยุค'];
const PERIOD_LOAN = [/โอเค|ซอรี่|แต๊งกิ้ว|เบบี๋|แฟนคลับ|ชิลล์|เวิร์ก/u, 'คำทับศัพท์อังกฤษในฉากย้อนยุค'];
const ARCHAIC_IN_MODERN = [/ข้าน้อย|ขอรับ|ท่านผู้อาวุโส|พ่ะย่ะค่ะ|เพคะ/u, 'ภาษาโบราณในแนวปัจจุบัน'];
const CHINESE_IN_WEST = [/ศิษย์พี่|ศิษย์น้อง|ยุทธภพ|บำเพ็ญ|เจ้าสำนัก|ลมปราณ/u, 'ศัพท์จีนในแฟนตาซีตะวันตก', /师兄|師兄|师弟|師弟|师姐|師姐|师妹|師妹|江湖|武林|宗门|宗門|掌门|掌門|사형|무림|강호/u];

export const GENRE_GUIDES = {
  natural: {
    focus: 'Default webtoon register. Let each relationship decide formality.',
    examples: [['I can\'t believe you did that.', 'ไม่อยากเชื่อเลยว่าจะทำแบบนี้', 'ฉันไม่สามารถเชื่อได้ว่าคุณทำสิ่งนั้น'],
      ['괜찮아?', 'เป็นอะไรไหม?', 'มันโอเคหรือไม่?']]
  },
  shonen: {
    focus: 'Battle pacing: short shouts, exact directions, consistent technique names. Keep a technique name identical every time it appears; keep the bracket style of the source (「」『』《》<> []).',
    examples: [['Watch your back!', 'ระวังข้างหลัง!', 'ดูหลังของคุณ!'], ['「螺旋丸」!', '「ระเบิดวงจักร」!', 'ลูกบอลเกลียว!'],
      ['아직 안 끝났어!', 'ยังไม่จบหรอก!', 'มันยังไม่เสร็จสิ้น!']],
    terms: [T('쾅|ドーン|BOOM', 'ตูม!', { sfx: true }), T('휙|シュッ|WHOOSH|SWISH', 'ฟิ้ว!/ฟุ่บ!', { sfx: true }),
      T('퍽|ドカッ|POW|WHAM', 'ผัวะ!', { sfx: true }), T('챙|キン|CLANG', 'เคร้ง!', { sfx: true })],
    detect: /필살기|必殺技|必杀技|奥義|奧義|finishing move|special move/iu,
    lockTerms: true
  },
  fantasy: {
    focus: 'Western magic and knights. ข้า/เจ้า only for nobles, ancient beings or formal rank gaps. Use western titles (ท่านดยุก, ท่านเคานต์, เซอร์). Avoid Chinese sect vocabulary unless the source text itself uses Chinese martial terms (e.g. 师兄).',
    examples: [['You got away last time, but this time you cannot escape.', 'คราวก่อนเจ้าหนีไปได้ แต่ครั้งนี้หนีไม่รอดแน่', 'ครั้งที่แล้วเจ้าอาจหนีไปได้'],
      ['공작님, 마탑에서 연락이 왔습니다.', 'ท่านดยุก หอเวทติดต่อมาแล้ว', 'ท่านดยุก หอคอยเวทมนตร์ได้ทำการติดต่อมา']],
    terms: [T('기사단|騎士団|骑士团|Knights', 'อัศวิน'), T('마법사|魔法使い|魔法师|魔法師|Wizard|Mage', 'จอมเวท/นักเวท'),
      T('마탑|魔塔|Magic Tower', 'หอเวท'), T('마나|マナ|Mana', 'มานา'), T('영지|領地|领地', 'ดินแดน/อาณาเขต'),
      T('공작님|公爵|Duke', 'ดยุก'), T('백작|伯爵', 'เคานต์'), T('후작|侯爵|Marquis', 'มาร์ควิส'),
      T('성기사|聖騎士|圣骑士|Paladin', 'อัศวินศักดิ์สิทธิ์'), T('마왕|魔王|Demon King', 'จอมมาร'), T('용사|勇者', 'ผู้กล้า')],
    forbid: [CHINESE_IN_WEST],
    polish: [[/마탑|Magic Tower/iu, /หอคอยเวทมนตร์/gu, 'หอเวท'], [/공작님|Duke/iu, /ท่านดยุค/gu, 'ท่านดยุก']],
    detect: /기사단|마법사|마탑|마나|영지|공작님|백작|騎士|魔法使い|魔導|魔塔|骑士|魔法师|knights?\b|wizard|mage\b|\bmana\b|\bduke\b/iu,
    lockTerms: true
  },
  wuxia: {
    focus: 'Wuxia/murim. Seniority words are fixed: 师兄=ศิษย์พี่, 师弟=ศิษย์น้อง, 师父=ท่านอาจารย์, 前辈=ท่านผู้อาวุโส. Self-address ข้า/ข้าน้อย/ผู้น้อย by rank; never ครับ/ค่ะ/โอเค. Technique and sect names stay identical across chapters.',
    examples: [['师兄，别逞强了。', 'ศิษย์พี่ อย่าฝืนเลย', 'พี่ชายอาวุโส อย่าแสร้งเข้มแข็งเลยครับ'],
      ['사형, 마교가 움직였습니다.', 'ศิษย์พี่ พรรคมารเคลื่อนไหวแล้ว', 'พี่ชาย ลัทธิปีศาจได้ทำการเคลื่อนไหว'],
      ['晚辈不敢。', 'ผู้น้อยมิกล้า', 'ผมไม่กล้าครับ']],
    terms: [T('师兄|師兄|사형', 'ศิษย์พี่'), T('师弟|師弟|사제', 'ศิษย์น้อง'), T('师姐|師姐|사저', 'ศิษย์พี่หญิง/ศิษย์พี่'),
      T('师妹|師妹|사매', 'ศิษย์น้องหญิง/ศิษย์น้อง'), T('师父|師父|师尊|師尊|사부', 'อาจารย์'), T('掌门|掌門|장문인', 'เจ้าสำนัก'),
      T('江湖|강호', 'ยุทธภพ'), T('武林|무림', 'ยุทธภพ/บู๊ลิ้ม/ยุทธจักร'), T('内力|內力|내공', 'พลังภายใน/กำลังภายใน'),
      T('轻功|輕功|경공', 'วิชาตัวเบา'), T('点穴|點穴|점혈', 'สกัดจุด'), T('前辈|前輩', 'ผู้อาวุโส'), T('晚辈|晚輩', 'ผู้น้อย'),
      T('大侠|大俠|대협', 'จอมยุทธ์/ท่านจอมยุทธ์'), T('魔教|마교', 'พรรคมาร/ลัทธิมาร'), T('少林|소림', 'เส้าหลิน'), T('武当|武當|무당', 'บู๊ตึ๊ง/อู่ตัง')],
    forbid: [PERIOD_MODERN],
    polish: [[/师兄|師兄|사형/u, /พี่ชายอาวุโส|พี่ชายรุ่นพี่/gu, 'ศิษย์พี่'], [/师弟|師弟|사제/u, /น้องชายรุ่นน้อง|น้องชายอาวุโส/gu, 'ศิษย์น้อง'],
      [/江湖|강호/u, /แม่น้ำและทะเลสาบ/gu, 'ยุทธภพ'], [/魔教|마교/u, /ลัทธิปีศาจ/gu, 'พรรคมาร']],
    detect: /师兄|師兄|江湖|武林|内力|內力|轻功|輕功|掌门|掌門|大侠|大俠|사형|무림|내공|마교|장문인|강호|murim/iu,
    context: 10, notes: 'sect affiliation, seniority and martial techniques of each character', lockTerms: true
  },
  xianxia: {
    focus: 'Cultivation. Realm names are a fixed ladder; never rename or skip a realm. Keep spiritual power, pills, treasures and immortal titles distinct. Elders address juniors with เจ้า; juniors use ข้า/ศิษย์. No modern endings.',
    examples: [['师父，我还没突破。再给我三天。', 'ท่านอาจารย์ ศิษย์ยังทะลวงขั้นไม่ได้ ขอเวลาอีกสามวัน', 'อาจารย์ครับ ผมยังไม่ได้ฝ่าทะลุ'],
      ['他已经是金丹期了！', 'เขาอยู่ขั้นแก่นทองคำแล้ว!', 'เขาเป็นช่วงลูกกลอนทองแล้ว!'],
      ['道友请留步。', 'สหายเต๋า โปรดหยุดก่อน', 'เพื่อนเต๋ากรุณาหยุดเท้า']],
    terms: [T('炼气|煉氣|練氣|Qi Refining|Qi Condensation', 'หลอมลมปราณ/รวบรวมลมปราณ'), T('筑基|築基|Foundation Establishment', 'สร้างรากฐาน'),
      T('金丹|Golden Core', 'แก่นทองคำ/ลูกแก้วทองคำ'), T('元婴|元嬰|Nascent Soul', 'ปฐมวิญญาณ/ทารกวิญญาณ'), T('化神|Soul Formation', 'แปลงเทพ/หลอมวิญญาณ'),
      T('渡劫|Tribulation', 'ข้ามทัณฑ์/ฝ่าทัณฑ์'), T('天劫|Heavenly Tribulation', 'ทัณฑ์สวรรค์'), T('大乘', 'มหายาน'),
      T('灵气|靈氣|Spiritual Qi', 'พลังวิญญาณ/ปราณวิญญาณ'), T('灵石|靈石|Spirit Stone', 'ศิลาวิญญาณ/หินวิญญาณ'), T('丹药|丹藥', 'โอสถ/ยาเม็ด'),
      T('突破', 'ทะลวง/ฝ่า'), T('宗门|宗門|Sect', 'สำนัก'), T('修炼|修煉|수련', 'บำเพ็ญ/ฝึกฝน'), T('法宝|法寶', 'อาวุธวิเศษ/ของวิเศษ'),
      T('道友', 'สหายเต๋า'), T('长老|長老|장로', 'ผู้อาวุโส')],
    forbid: [PERIOD_MODERN],
    polish: [[/金丹/u, /ลูกกลอนทอง(?:คำ)?|ยาเม็ดทอง/gu, 'แก่นทองคำ'], [/筑基|築基/u, /การสร้างฐาน(?:ราก)?/gu, 'สร้างรากฐาน'],
      [/道友/u, /เพื่อนเต๋า/gu, 'สหายเต๋า']],
    detect: /筑基|築基|金丹|元婴|元嬰|渡劫|灵气|靈氣|灵石|靈石|修炼|修煉|修仙|道友|丹药|丹藥|cultivat|golden core|nascent soul|축기|금단|수련/iu,
    context: 12, notes: 'each character\'s current cultivation realm, techniques and treasures', lockTerms: true
  },
  isekai: {
    focus: 'Reincarnated or summoned modern protagonist. Inner monologue stays modern and casual; locals speak by rank and setting. Do not let modern slang leak into locals unless the source does.',
    examples: [['ここはどこだ…？', 'ที่นี่มันที่ไหนกันเนี่ย…?', 'ที่นี่คือที่ไหน…?'],
      ['冒険者ギルドへようこそ！', 'ยินดีต้อนรับสู่กิลด์นักผจญภัย!', 'ยินดีต้อนรับสู่สมาคมนักเสี่ยงภัย!']],
    terms: [T('이세계|異世界|异世界', 'ต่างโลก'), T('전생|転生', 'เกิดใหม่/กลับชาติมาเกิด'), T('소환|召喚|召唤', 'อัญเชิญ'),
      T('모험가|冒険者|冒险者|Adventurer', 'นักผจญภัย'), T('길드|ギルド|Guild', 'กิลด์'), T('용사|勇者', 'ผู้กล้า'), T('마왕|魔王', 'จอมมาร')],
    polish: [[/길드|ギルド|guild/iu, /สมาคมนักผจญภัย|สมาคมนักเสี่ยงภัย/gu, 'กิลด์นักผจญภัย']],
    detect: /이세계|異世界|异世界|転生|召喚|冒険者|모험가|another world|isekai|reincarnat|summoned/iu
  },
  game: {
    focus: 'Game/system UI. System windows are concise noun phrases. Keep every number, sign (+/-/%), stat abbreviation (HP MP SP EXP XP STR AGI INT VIT LV) and bracket type exactly as the source ([ ] 【 】 < > 『 』). Never add brackets if the source has none. Use the same wording for the same notification every time.',
    examples: [['Quest complete.', 'ภารกิจสำเร็จ', '[ภารกิจสำเร็จ]'], ['You gained 50 XP.', 'ได้รับ 50 XP', 'คุณได้รับค่าประสบการณ์ห้าสิบ'],
      ['【스킬 \'화염구\'를 획득했습니다.】', '【ได้รับสกิล \'ลูกไฟ\'】', 'คุณได้รับทักษะลูกบอลไฟ'], ['LEVEL UP!', 'เลเวลอัพ!', 'ระดับขึ้น!']],
    terms: [T('레벨 업|레벨업|LEVEL UP|レベルアップ|升级', 'เลเวลอัพ'), T('퀘스트|クエスト|Quest|任务', 'ภารกิจ/เควสต์'),
      T('스킬|スキル|Skill|技能', 'สกิล'), T('상태창|ステータス|Status Window|状态栏', 'หน้าต่างสถานะ/สถานะ'), T('인벤토리|インベントリ|Inventory', 'ช่องเก็บของ/อินเวนทอรี'),
      T('경험치|経験値|经验值', 'ค่าประสบการณ์/EXP'), T('보상|報酬|奖励|Reward', 'รางวัล'), T('칭호|称号', 'ฉายา'), T('던전|ダンジョン|Dungeon', 'ดันเจียน'),
      T('아이템|アイテム|道具', 'ไอเทม'), T('시스템|システム|系统|系統', 'ระบบ')],
    keepTokens: /\b(?:HP|MP|SP|EXP|XP|STR|AGI|INT|VIT|DEX|LUK|LV|Lv)\b/gu,
    polish: [[/LEVEL ?UP|레벨 ?업|レベルアップ/iu, /ระดับขึ้น|ระดับเพิ่มขึ้น/gu, 'เลเวลอัพ']],
    detect: /\bLEVEL ?UP\b|\bQUEST\b|\bEXP\b|상태창|레벨|퀘스트|스킬|경험치|ステータス|レベル|クエスト|スキル|经验值|技能|等级|status window|\[system\]|【システム】|【系统】/iu,
    notes: 'levels, skills, titles and stat values of the protagonist', lockTerms: true
  },
  hunter: {
    focus: 'Modern hunters, gates and guilds. Keep ranks as แรงก์ S/A/B. Contemporary speech only, no period diction.',
    examples: [['The guild sent reinforcements. Hold the gate!', 'กิลด์ส่งกำลังเสริมมาแล้ว รักษาเกตไว้!', 'สมาคมได้ส่งกำลังเสริม ยึดประตูไว้!'],
      ['S급 헌터가 나타났다!', 'ฮันเตอร์แรงก์ S โผล่มาแล้ว!', 'นักล่าระดับเอสได้ปรากฏตัว!']],
    terms: [T('헌터|ハンター|猎人|獵人|Hunter', 'ฮันเตอร์'), T('게이트|ゲート|Gate', 'เกต/ประตูมิติ'), T('던전 브레이크|Dungeon Break', 'ดันเจียนแตก'),
      T('레이드|レイド|Raid', 'เรด'), T('각성자|覚醒者|觉醒者|Awakened', 'ผู้ตื่นรู้/ผู้ตื่นพลัง'), T('길드|ギルド|Guild', 'กิลด์'),
      T('마정석|魔石|Mana Crystal|Magic Stone', 'คริสตัลมานา/หินมานา'), T('헌터 협회|Hunter Association', 'สมาคมฮันเตอร์')],
    forbid: [ARCHAIC_IN_MODERN],
    polish: [
      [/헌터|hunter/iu, /นักล่า(?=แรงก์|ระดับ|\s|$)/gu, 'ฮันเตอร์'],
      [/[SABCDE]급/u, /ระดับ ?เอส(?![ก-๙])/gu, 'แรงก์ S'],
      [/[SABCDE]급/u, /ระดับ ?([SABCDE])(?![ก-๙])/gu, 'แรงก์ $1']
    ],
    detect: /헌터|게이트|각성자|던전 브레이크|레이드|ハンター|ゲート|猎人|獵人|\bhunters?\b|dungeon break|awakened/iu,
    lockTerms: true
  },
  court: {
    focus: 'Royal court. Use ราชาศัพท์ only for royalty and only at the right level (เสวย, บรรทม, เสด็จ, ทรง+noun/verb). Officials self-address กระหม่อม/หม่อมฉัน by gender only when known. Never invent royalty or rank.',
    examples: [['Your Majesty, the envoy has arrived.', 'ฝ่าบาท ราชทูตมาถึงแล้ว', 'พระองค์ ทูตมาแล้วครับ'],
      ['陛下用膳了吗？', 'ฝ่าบาทเสวยแล้วหรือยัง', 'ฝ่าบาททรงกินข้าวแล้วยัง']],
    terms: [T('폐하|陛下|Your Majesty', 'ฝ่าบาท'), T('太监|太監|내관', 'ขันที'), T('宫女|宮女|궁녀', 'นางกำนัล'), T('朕', 'เรา'),
      T('丞相|승상', 'อัครเสนาบดี'), T('将军|將軍|장군', 'ท่านแม่ทัพ/แม่ทัพ'), T('太子|태자|皇太子', 'รัชทายาท/องค์รัชทายาท')],
    forbid: [[/ทรง(?:กิน|นอน|ไป(?=ไหน|แล้ว|ยัง|\s|$)|มา(?=หา|แล้ว|ยัง|\s|$))/u, 'ราชาศัพท์ไม่ถูกระดับ'], PERIOD_LOAN],
    polish: [[/陛下|폐하|majesty/iu, /ทรงกินข้าว/gu, 'เสวย']],
    detect: /폐하|전하|陛下|殿下|皇上|太监|太監|宫女|宮女|朕|本宫|本宮|황제|황후|your majesty|your highness/iu,
    notes: 'rank and title of each character at court'
  },
  school: {
    focus: 'School life. Peers: casual (เรา/นาย/แก by closeness); juniors to seniors: รุ่นพี่ + polite; to teachers: อาจารย์/ครู + polite. Keep a pair\'s pronouns stable.',
    examples: [['오빠, 아직 안 갔어? 같이 가자.', 'พี่ ยังไม่กลับอีกเหรอ ไปด้วยกันสิ', 'โอปป้า ยังไม่ไปอีกหรือ ไปด้วยกันเถอะ'],
      ['先輩、待ってください！', 'รุ่นพี่ รอก่อนสิ!', 'เซมไป กรุณารอด้วย!']],
    terms: [T('선배|先輩|前辈|Senpai', 'รุ่นพี่'), T('후배|後輩|后辈|Kouhai', 'รุ่นน้อง'), T('학생회장|生徒会長|学生会长', 'ประธานนักเรียน'),
      T('동아리|部活|社团|社團', 'ชมรม'), T('담임|担任|班主任', 'ครูประจำชั้น'), T('반장|学級委員|班长', 'หัวหน้าห้อง')],
    polish: [[/先輩|선배|senpai/iu, /เซมไป|ซอนแบ/gu, 'รุ่นพี่']],
    detect: /선배|후배|반장|학생회|동아리|先輩|後輩|部活|生徒会|学校|학교|教室|교실|senpai|homeroom|班主任/iu
  },
  shojo: {
    focus: 'Romance. Keep the exact closeness: awkward lines stay awkward, boundaries stay firm. Never add ที่รัก or pet names that are not in the source.',
    examples: [['一緒に帰らない？', 'กลับด้วยกันไหม?', 'กลับบ้านด้วยกันไหมที่รัก?'],
      ['Tu m’en veux encore ? Je suis désolé.', 'ยังโกรธอยู่เหรอ ขอโทษนะ', 'คุณยังโกรธฉันอยู่หรือไม่ ฉันเสียใจ']],
    forbid: [[/ที่รัก|ดาร์ลิ้ง|เบบี๋/u, 'เติมความสนิทเกินต้นฉบับ', /darling|honey|babe|baby|sweetheart|dear|자기|여보|ダーリン|ハニー|亲爱|親愛|宝贝|寶貝|chéri|cariño|querid|sayang|amor/iu]],
    detect: /좋아해|사랑해|데이트|고백|好きです|愛してる|告白|デート|喜欢你|我爱你|约会|i love you|confess/iu,
    context: 9, notes: 'relationship stage and how each pair addresses each other'
  },
  drama: {
    focus: 'Emotional drama. Keep pauses, hesitation and what is left unsaid. Do not explain feelings or add words the character did not say.',
    examples: [['A gente dá um jeito. Não desista.', 'เดี๋ยวเราหาทางกันได้ อย่าเพิ่งยอมแพ้', 'พวกเราจะหาวิธีแก้ปัญหานี้ได้อย่างแน่นอน คุณไม่ควรยอมแพ้'],
      ['私はただ…聞いてほしかった。', 'ฉันแค่… อยากให้เธอฟัง', 'ฉันแค่ต้องการให้เธอรับฟังความรู้สึกเจ็บปวดของฉัน']],
    maxRatio: true, context: 10, notes: 'unresolved conflicts and how each pair addresses each other'
  },
  comedy: {
    focus: 'Comedy. Preserve setup → punchline timing and line breaks across bubbles. If a pun cannot survive, use a Thai pun with the same function; never add extra jokes.',
    examples: [['¿Me tomas el pelo? ¡Eso es imposible!', 'แกล้งกันใช่ไหม? เป็นไปไม่ได้หรอก!', 'คุณกำลังดึงผมของฉันหรือ?'],
      ['정신 차려!', 'ตั้งสติหน่อย!', 'จับจิตวิญญาณไว้!']],
    punCheck: /ダジャレ|親父ギャグ|おやじギャグ|말장난|아재개그|谐音|諧音|双关|雙關|\bpun\b|wordplay|jeu de mots|juego de palabras|trocadilho/iu
  },
  seinen: {
    focus: 'Dark fantasy. Restrained, heavy diction. Preserve menace that is in the source; never add gore, threats or profanity.',
    examples: [['The curse is still here. Even after all these years.', 'คำสาปยังอยู่… แม้ผ่านมาหลายปีแล้วก็ตาม', 'คำสาปบ้าๆ นี่ยังอยู่ ไอ้เวรเอ๊ย']],
    terms: [T('저주|呪い|诅咒|詛咒|Curse', 'คำสาป'), T('악마|悪魔|恶魔|惡魔|Demon', 'ปีศาจ/อสูร')],
    polish: [[/저주|呪い|curse/iu, /คำสาปแช่ง/gu, 'คำสาป']],
    detect: /저주|呪い|诅咒|詛咒|\bcursed?\b|demons?\b|악마|悪魔|恶魔|corpse|시체|死体|尸体/iu
  },
  horror: {
    focus: 'Horror. Keep suspense, pauses (…) and ambiguity. Unseen things stay unseen: "something" stays อะไรบางอย่าง, never ผี unless the source names a ghost.',
    examples: [['Did you hear that? We are not alone.', 'ได้ยินเสียงนั่นไหม… เราไม่ได้อยู่กันลำพัง', 'ได้ยินผีไหม เรามีผีอยู่ด้วย'],
      ['何かいる…', 'มีอะไรบางอย่างอยู่…', 'มีผีอยู่…']],
    terms: [T('끼익|ギィ|キィ|CREAK', 'เอี๊ยด…', { sfx: true }), T('똑똑|トントン|コンコン|KNOCK', 'ก๊อก ก๊อก', { sfx: true }),
      T('바스락|ガサッ|ガサガサ|RUSTLE', 'กรอบแกรบ', { sfx: true }), T('스윽|スーッ', 'ฟึ่บ…', { sfx: true })],
    forbid: [[/ผี|วิญญาณร้าย|ปีศาจ/u, 'เฉลยสิ่งที่ต้นฉบับยังไม่บอก', /ghost|spirit|demon|phantom|幽霊|霊|鬼|妖|유령|귀신|악령|призрак|fantasma|hantu|ma\b|fantôme|geist/iu]],
    maxRatio: true,
    detect: /귀신|유령|幽霊|心霊|怨灵|怨靈|\bghosts?\b|haunted|흉가|비명|悲鳴/iu
  },
  mystery: {
    focus: 'Mystery. Exact times, dates, places, quantities and alibis are evidence: never change, round or drop them. Keep a suspect\'s uncertainty and never resolve ambiguity early.',
    examples: [['Вы ведь не забыли? Он мог солгать.', 'คุณคงไม่ลืมใช่ไหม เขาอาจโกหกก็ได้', 'คุณลืมแล้ว เขาโกหก'],
      ['犯行時刻は午後9時15分だ。', 'เวลาก่อเหตุคือ 21:15 น.', 'เกิดเหตุตอนสามทุ่ม']],
    terms: [T('범인|犯人|凶手|Culprit', 'คนร้าย'), T('알리바이|アリバイ|不在场证明|不在場證明|Alibi', 'ข้อแก้ตัว/พยานที่อยู่/อาลิบาย'), T('탐정|探偵|侦探|偵探|Detective', 'นักสืบ')],
    polish: [[/アリバイ|알리바이|alibi/iu, /ข้อแก้ตัวที่อยู่/gu, 'พยานที่อยู่']],
    timeCheck: true, context: 14, notes: 'clues, suspects, alibis and exact times'
  },
  scifi: {
    focus: 'Sci-fi. Technical terms, units and identifiers (model numbers like MK-II, X-23) stay consistent and verbatim. Machine/AI status messages are terse.',
    examples: [['Engine failure. Oxygen remaining: 12 minutes.', 'เครื่องยนต์ขัดข้อง ออกซิเจนเหลือ 12 นาที', 'เครื่องยนต์ล้มเหลว ออกซิเจนที่ยังคงเหลืออยู่สิบสองนาที']],
    terms: [T('워프|ワープ|Warp|跃迁|躍遷', 'วาร์ป'), T('우주선|宇宙船|飞船|飛船|Spaceship|Starship', 'ยานอวกาศ'), T('안드로이드|アンドロイド|Android', 'แอนดรอยด์')],
    keepTokens: /\b[A-Z]{1,4}-?\d{1,4}[A-Z]?\b|\bMK-?[IVX]+\b/gu,
    polish: [[/engine failure/iu, /เครื่องยนต์ล้มเหลว/gu, 'เครื่องยนต์ขัดข้อง']],
    detect: /우주선|spaceship|starship|\bwarp\b|宇宙船|飞船|飛船|android|안드로이드|アンドロイド|cyborg|사이보그|plasma|레이저|レーザー|reactor/iu
  },
  daily: {
    focus: 'Slice of life. Relaxed, age-appropriate everyday speech; food, chores and small talk sound natural.',
    examples: [['寄り道しない？', 'แวะกินอะไรก่อนไหม?', 'คุณจะไม่แวะระหว่างทางหรือ?'], ['もういいよ。今日は帰ろう。', 'พอเถอะ วันนี้กลับกันเถอะ', 'มันดีแล้ว วันนี้กลับบ้านกัน']]
  },
  historical: {
    focus: 'Period piece. Diction fits the era and country; no modern loanwords, no modern endings unless the style era is set to modern. Do not invent court or sect titles.',
    examples: [['We leave at dawn. Prepare the horses.', 'เราจะออกเดินทางตอนรุ่งสาง เตรียมม้าไว้', 'เราจะออกตอนเช้า โอเค เตรียมม้า'],
      ['나리, 큰일 났습니다!', 'นายท่าน เกิดเรื่องใหญ่แล้ว!', 'คุณผู้ชาย มีปัญหาใหญ่ครับ!']],
    terms: [T('나리|旦那様|老爷|老爺', 'นายท่าน'), T('양반|両班', 'ขุนนาง'), T('사또', 'ท่านเจ้าเมือง')],
    forbid: [PERIOD_LOAN],
    polish: [[/나리|旦那様|老爺|老爷/u, /คุณผู้ชาย/gu, 'นายท่าน']],
    detect: /조선|Joseon|江戸|大名|藩主|대감|나리|사또|양반|samurai|武士|旦那様/iu
  },
  regression: {
    focus: 'Regression/second life. Keep the two timelines distinct: past life (ชาติก่อน/ครั้งก่อน) vs now (ชาตินี้/ครั้งนี้). The protagonist\'s inner voice knows the future; never turn known future events into guesses.',
    examples: [['회귀한 지 3년, 이번 생에는 놓치지 않는다.', 'ย้อนเวลามาได้สามปีแล้ว ชาตินี้จะไม่ปล่อยให้หลุดมือแน่', 'ฉันกลับมาสามปี ในชีวิตนี้ฉันอาจจะไม่พลาด'],
      ['前世，他害死了我全家。', 'ชาติก่อน เขาฆ่าครอบครัวข้าทั้งหมด', 'ในชาติที่แล้วเขาอาจทำร้ายครอบครัว']],
    terms: [T('회귀|回帰|重生|回歸', 'ย้อนเวลา/เกิดใหม่/ย้อนกลับมา'), T('회귀자|回帰者', 'ผู้ย้อนเวลา'), T('전생|前世', 'ชาติก่อน/ชาติที่แล้ว'),
      T('이번 생|今生|今世', 'ชาตินี้'), T('복수|復讐|复仇|復仇', 'แก้แค้น/ล้างแค้น')],
    polish: [[/이번 생|今生|今世/u, /ในชีวิตนี้/gu, 'ชาตินี้'], [/전생|前世/u, /ชีวิตก่อน|ชีวิตที่แล้ว/gu, 'ชาติก่อน']],
    detect: /회귀|回帰|重生|前世|이번 생|今生|regress|second life|back in time|タイムリープ|やり直/iu,
    context: 12, notes: 'what happened in the previous timeline versus the current one', lockTerms: true
  },
  villainess: {
    focus: 'Villainess/otome isekai. Aristocratic register (คุณหนู, ท่านดยุก, องค์ชาย). Keep the "original novel" plot vs the protagonist\'s changes distinct; sharp sarcasm in elegant polite Thai.',
    examples: [['원작에서 악녀는 파혼당하고 죽는다.', 'ในนิยายต้นฉบับ นางร้ายถูกถอนหมั้นแล้วก็ตาย', 'ในงานต้นฉบับ ผู้หญิงชั่วร้ายถูกยกเลิกงานแต่งงานและตาย'],
      ['婚約を破棄させていただきます。', 'ขออนุญาตถอนหมั้น', 'ฉันจะทำลายการหมั้น']],
    terms: [T('악녀|悪役令嬢|恶女|惡女|恶毒女配|Villainess', 'นางร้าย'), T('영애|令嬢|Young Lady', 'คุณหนู'), T('공녀', 'คุณหนู/ท่านหญิง'),
      T('황태자|皇太子|Crown Prince', 'องค์รัชทายาท/รัชทายาท'), T('원작|原作', 'ต้นฉบับ'), T('여주인공|ヒロイン|女主', 'นางเอก'),
      T('파혼|婚約破棄|退婚', 'ถอนหมั้น'), T('약혼자|婚約者|未婚夫|未婚妻|Fiancé', 'คู่หมั้น')],
    polish: [[/파혼|婚約破棄|退婚/u, /ยกเลิกการหมั้น|ทำลายการหมั้น/gu, 'ถอนหมั้น'], [/악녀|悪役令嬢|villainess/iu, /ผู้หญิงชั่วร้าย|หญิงชั่วร้าย/gu, 'นางร้าย']],
    detect: /악녀|悪役令嬢|恶女|惡女|恶毒女配|영애|令嬢|공녀|婚約破棄|파혼|villainess|원작|ヒロイン/iu,
    context: 10, notes: 'original-novel plot versus changes, and how each pair addresses each other'
  },
  sports: {
    focus: 'Sports. Scores, times, positions and match phases stay exact. Shouts are short; use the sport terms Thai commentators use.',
    examples: [['전반전 종료 2분 전, 슛!', 'อีก 2 นาทีหมดครึ่งแรก ยิง!', 'สองนาทีก่อนครึ่งแรกจบ ยิงประตู!'], ['ナイスパス！', 'ส่งสวย!', 'การส่งที่ดี!']],
    terms: [T('전반전|前半戦|上半场', 'ครึ่งแรก'), T('후반전|後半戦|下半场', 'ครึ่งหลัง'), T('연장전|延長戦|加时赛', 'ต่อเวลา'),
      T('감독님|監督|教练|教練|Coach', 'โค้ช'), T('주장|キャプテン|队长|Captain', 'กัปตัน'), T('에이스|エース|王牌|Ace', 'เอซ/ตัวเก่ง'), T('슛|シュート|射门|射門', 'ยิง/ชู้ต')],
    polish: [[/ナイスパス|nice pass/iu, /การส่งที่ดี/gu, 'ส่งสวย']],
    detect: /슛|전반전|후반전|シュート|前半戦|後半戦|射门|射門|投篮|投籃|touchdown|offside|home ?run|free throw|penalty kick|홈런|ホームラン|インターハイ|전국대회/iu,
    notes: 'score, opponents and each player\'s position'
  },
  office: {
    focus: 'Office/corporate. Titles follow Thai workplaces (ท่านประธาน, ผู้จัดการ, หัวหน้า). Polite to superiors, casual among close colleagues; keep corporate jargon crisp.',
    examples: [['부장님, 오늘도 야근입니까?', 'ผู้จัดการ วันนี้ต้องทำโอทีอีกแล้วเหรอ', 'ท่านหัวหน้าแผนก วันนี้ทำงานกลางคืนอีกหรือ'],
      ['社長がお呼びです。', 'ท่านประธานเรียกพบ', 'ประธานบริษัทกำลังเรียกคุณ']],
    terms: [T('사장님|社長|总经理|總經理|CEO', 'ท่านประธาน/ประธาน'), T('부장님|部長|部长', 'ผู้จัดการ/ผู้จัดการฝ่าย/หัวหน้าฝ่าย'), T('팀장님|チーム長|组长', 'หัวหน้าทีม'),
      T('과장님|課長|科长', 'หัวหน้าแผนก/หัวหน้า'), T('야근|残業|加班', 'โอที/ทำงานล่วงเวลา'), T('신입|新入社員|新人', 'พนักงานใหม่/เด็กใหม่'), T('인턴|インターン|实习生', 'เด็กฝึกงาน')],
    polish: [[/야근|残業|加班|overtime/iu, /ทำงานกลางคืน/gu, 'ทำโอที']],
    detect: /부장님|과장님|팀장님|대리님|사장님|야근|部長|課長|社長|残業|总经理|加班|overtime|intern/iu
  },
  cooking: {
    focus: 'Cooking. Dish and ingredient names stay accurate; taste reactions are vivid but not exaggerated beyond the source.',
    examples: [['この出汁、深みがある…！', 'น้ำซุปนี้รสลึกล้ำมาก…!', 'น้ำสต็อกนี้มีความลึก!'], ['불맛이 살아있어!', 'กลิ่นกระทะชัดมาก!', 'รสชาติไฟยังมีชีวิตอยู่!']],
    terms: [T('셰프|シェフ|主厨|主廚|Chef', 'เชฟ'), T('레시피|レシピ|食谱|食譜|Recipe', 'สูตร'), T('육수|出汁|高汤|高湯', 'น้ำซุป/น้ำสต็อก'),
      T('불맛|鍋気', 'กลิ่นกระทะ'), T('우마미|旨味|鲜味|Umami', 'อูมามิ')],
    polish: [[/불맛/u, /รสชาติไฟ/gu, 'กลิ่นกระทะ'],
      [/深み|depth of flavou?r/iu, /มีความลึก/gu, 'รสลุ่มลึก'],
      [/火加減|불 조절/u, /ความร้อนที่สมบูรณ์แบบ/gu, 'คุมไฟได้พอดีเลย']],
    detect: /요리|레시피|셰프|料理|レシピ|シェフ|厨师|廚師|菜谱|recipe|\bchef\b|seasoning/iu
  },
  military: {
    focus: 'Military. Ranks and unit sizes use Thai military terms; radio talk is clipped (รับทราบ, เปลี่ยน). Keep coordinates, times and numbers exact.',
    examples: [['Roger that. Over.', 'รับทราบ เปลี่ยน', 'โรเจอร์ จบ'], ['대위님, 2소대가 고립됐습니다!', 'ผู้กอง หมวด 2 ถูกตัดขาดแล้ว!', 'กัปตัน ทีมสองโดดเดี่ยว!']],
    terms: [T('대위|大尉|上尉', 'ร้อยเอก/ผู้กอง'), T('중위|中尉', 'ร้อยโท'), T('소위|少尉', 'ร้อยตรี'), T('소령|少佐|少校', 'พันตรี'),
      T('중령|中佐|中校', 'พันโท'), T('대령|大佐|上校', 'พันเอก'), T('장군|将軍|將軍|将军|General', 'นายพล/แม่ทัพ'), T('사령관|司令官|司令', 'ผู้บัญชาการ'),
      T('소대|小隊|排', 'หมวด'), T('중대|中隊|连|連', 'กองร้อย'), T('대대|大隊|营|營', 'กองพัน'), T('저격수|狙撃手|狙击手|Sniper', 'พลซุ่มยิง/สไนเปอร์'),
      T('Roger|Copy that|了解|알겠다 오버', 'รับทราบ', { check: false })],
    polish: [
      [/^(?:roger(?: that)?|copy that)[.!]?(?:\s+over[.!]?)?$/iu, /^โรเจอร์(?:\s*นั่น(?:แหละ)?)?\.?/u, 'รับทราบ'],
      [/(?:^|[.!?]\s+)over[.!]?$/iu, /(?:^|[.!\s]+)(?:เกิน|จบการส่ง|จบ|โอเวอร์)[.!]?$/u, ' เปลี่ยน']
    ],
    detect: /소대|중대|대위|중위|소령|사령관|小隊|中隊|大尉|中尉|司令官|少佐|连长|營長|营长|sergeant|lieutenant|platoon|\broger\b|저격/iu,
    notes: 'units, ranks and positions'
  },
  medical: {
    focus: 'Medical. Use real Thai clinical terms; dosages, vitals and times stay exact. Doctors\' jargon is brisk; patient talk is gentle.',
    examples: [['혈압이 떨어지고 있어요! 심정지입니다!', 'ความดันตกแล้ว! หัวใจหยุดเต้นแล้ว!', 'ความดันเลือดกำลังตก! เป็นการหยุดของหัวใจ!'],
      ['Push 1mg of epinephrine.', 'ฉีดอะดรีนาลีน 1 มก.', 'ผลักอีพิเนฟรินหนึ่งมิลลิกรัม']],
    terms: [T('수술|手術|手术|Surgery', 'ผ่าตัด'), T('응급실|救急|急诊|急診|Emergency Room', 'ห้องฉุกเฉิน'), T('레지던트|研修医|住院医', 'แพทย์ประจำบ้าน/เรสซิเดนต์'),
      T('간호사|看護師|护士|護士|Nurse', 'พยาบาล'), T('심정지|心停止|心脏骤停|Cardiac Arrest', 'หัวใจหยุดเต้น'), T('바이탈|バイタル|Vitals', 'สัญญาณชีพ'),
      T('혈압|血圧|血压|Blood Pressure', 'ความดัน')],
    polish: [[/심정지|心停止|cardiac arrest/iu, /การหยุดของหัวใจ|หยุดหัวใจ/gu, 'หัวใจหยุดเต้น']],
    detect: /수술|응급실|레지던트|간호사|심정지|혈압|手術|救急|研修医|看護師|心停止|血圧|手术|急诊|护士|心脏骤停|心臟驟停|血压|surgery|scalpel|\bCPR\b|바이탈|cardiac/iu,
    notes: 'patients, diagnoses and attending doctors'
  },
  bl: {
    focus: 'Boys\' love. Both partners are male: use ผม/นาย/พี่/เรา by relationship and keep male endings (ครับ) when a speaker is polite. Never feminize a speaker. Preserve the source\'s exact level of intimacy and consent.',
    examples: [['형, 나 좋아해?', 'พี่ ชอบผมไหม?', 'พี่คะ ชอบหนูไหม?'], ['先輩のこと、ずっと見てました。', 'ผมมองรุ่นพี่มาตลอดเลยครับ', 'ฉันมองรุ่นพี่มาตลอดค่ะ']],
    forbid: [[/ค่ะ|(?<!โย|รา|อุท)คะ(?=$|[\s!?….,])|ดิฉัน/u, 'คำลงท้ายเพศหญิงในเรื่อง BL (ตรวจผู้พูด)']],
    context: 9, notes: 'relationship stage and how each pair addresses each other'
  },
  gl: {
    focus: 'Girls\' love. Both partners are female: use ฉัน/เธอ/พี่/เรา by relationship and female endings (ค่ะ/คะ) when polite. Never masculinize a speaker. Preserve the source\'s exact level of intimacy and consent.',
    examples: [['언니, 나 좋아해?', 'พี่ ชอบฉันไหม?', 'พี่ครับ ชอบผมไหม?'], ['先輩のこと、ずっと見てました。', 'ฉันมองรุ่นพี่มาตลอดเลยค่ะ', 'ผมมองรุ่นพี่มาตลอดครับ']],
    forbid: [[/ครับ|(?:^|[\s!?…])ผม(?=จะ(?!ร่วง|ยาว|สั้น|หงอก|เสีย)|ไม่|ก็|ว่า|ชอบ|รัก|คิด|อยาก|ต้อง)|กระผม/u, 'คำลงท้ายเพศชายในเรื่อง GL (ตรวจผู้พูด)']],
    context: 9, notes: 'relationship stage and how each pair addresses each other'
  },
  polite: {
    focus: 'Polite, profanity-free Thai for all ages. Gendered endings only for identified speakers.',
    examples: [['Das dürfen Sie nicht. Bitte warten Sie hier.', 'ทำแบบนั้นไม่ได้นะ กรุณารอตรงนี้', 'คุณไม่ได้รับอนุญาต โปรดรอที่นี่']]
  },
  adult_18: {
    focus: 'Mature romance and drama. Follow the ADULT_18 EMOTIONAL PRECISION rules exactly.',
    examples: []
  }
};

const BASE_PROFANITY = /มึง|ไอ้เวร|ไอ้สัตว์|เหี้ย|(?<![ก-๙])สัส|ควย|แม่ง(?!าน)|ชิบหาย/u;
const SOURCE_PROFANITY = /fuck|shit|damn|bastard|bitch|crap|asshole|クソ|くそ|糞|野郎|てめ|ちくしょう|畜生|씨발|시발|씹|새끼|개새|존나|미친|他妈|他媽|妈的|媽的|混蛋|王八|блять|бля|сука|хрен|mierda|joder|puta|merda|porra|putain|merde|scheiße|scheisse|anjing|bangsat|\bđm\b|địt/iu;

export function guideFor(tone) {
  return GENRE_GUIDES[tone] || GENRE_GUIDES.natural;
}

export function contextSize(tone, blend) {
  return Math.min(16, Math.max(guideFor(tone).context || 8, blend && blend !== 'auto' ? guideFor(blend).context || 8 : 8));
}

export function storyNotesFocus(tone, blend) {
  const parts = [guideFor(tone).notes, blend && blend !== 'auto' ? guideFor(blend).notes : '']
    .filter(Boolean);
  return parts.length ? parts.join('; ') : 'names, relationships and forms of address';
}

function termsFor(tone, blend) {
  const list = [...(guideFor(tone).terms || [])];
  if (blend && blend !== 'auto' && blend !== tone) list.push(...(guideFor(blend).terms || []));
  return list;
}

// Terms whose source spelling occurs in the text, minus anything the series glossary overrides.
export function genreTerms(tone, style = {}, text = null, glossary = []) {
  const overridden = term => (glossary || []).some(g => g?.source && termInText(g, term.source.split('|')[0]));
  const all = termsFor(tone, style?.blend).filter(term => !overridden(term));
  if (text == null) return all.slice(0, 25);
  return all.filter(term => termInText(term, text));
}

function exampleLines(guide, limit) {
  return (guide.examples || []).slice(0, limit).map(([src, good, avoid]) =>
    JSON.stringify(src) + ' → ' + JSON.stringify(good) + (avoid ? ' (avoid ' + JSON.stringify(avoid) + ')' : ''));
}

// Detailed, prompt-ready genre guidance. Text limits the term bank to what appears on the page.
export function genreGuide(tone, style = {}, text = null, glossary = []) {
  const guide = guideFor(tone);
  const blend = style?.blend && style.blend !== 'auto' && style.blend !== tone && style.blend !== 'adult_18' ? style.blend : '';
  const lines = ['GENRE GUIDE: ' + guide.focus];
  const examples = exampleLines(guide, blend ? 3 : 4);
  if (blend) {
    lines.push('SECONDARY GENRE (' + blend + '): ' + guideFor(blend).focus + ' Apply it only to lines where that element appears; the main genre decides everything else.');
    examples.push(...exampleLines(guideFor(blend), 2));
  }
  if (examples.length) lines.push('Worked examples (source → good Thai, avoid): ' + examples.join(' | '));
  const terms = genreTerms(tone, style, text, glossary);
  if (terms.length) lines.push('Genre term bank (use when the source term appears; the series glossary wins on conflict): ' +
    terms.slice(0, 40).map(t => t.source + ' = ' + t.target).join('; '));
  if (style?.scene === 'fixed') lines.push('Keep this genre voice on every line, even in comic-relief or quiet scenes.');
  else lines.push('Scene shifts: when a panel is clearly comic relief, a flashback, a system message or a tender beat inside this genre, adapt that line\'s register to the scene while keeping names, terms and pronouns unchanged.');
  return lines.join('\n');
}

function countMatches(re, text) {
  if (!re) return [];
  return [...String(text || '').matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))].map(m => m[0]).sort();
}

const BRACKETS = [['[', ']'], ['【', '】'], ['『', '』'], ['「', '」'], ['<', '>'], ['《', '》']];

function lengthRatioLimit(source) {
  if (/[一-龯ぁ-ヿ]/u.test(source)) return 4.2;
  if (/[가-힣]/u.test(source)) return 3.4;
  return 2.1;
}

// Advisory checks per genre. Returns short Thai labels for the editor.
export function genreChecks(tone, style = {}, source = '', thai = '', glossary = []) {
  if (!source || !thai) return [];
  const notes = [];
  const guides = [guideFor(tone)];
  if (style?.blend && style.blend !== 'auto' && style.blend !== tone) guides.push(guideFor(style.blend));
  if (BASE_PROFANITY.test(thai) && !SOURCE_PROFANITY.test(source)) notes.push('อาจเติมคำหยาบที่ต้นฉบับไม่มี');
  for (const guide of guides) {
    for (const [pattern, label, unless] of guide.forbid || []) {
      if (label === PERIOD_MODERN[1] && style?.era === 'modern') continue;
      if (pattern.test(thai) && !(unless && unless.test(source))) notes.push(label);
    }
    if (guide.keepTokens) {
      const a = countMatches(guide.keepTokens, source), b = countMatches(guide.keepTokens, thai);
      if (a.some(token => !b.includes(token))) notes.push('ตัวย่อหรือรหัสหายไป');
    }
    if (guide === GENRE_GUIDES.game) {
      for (const [open, close] of BRACKETS) {
        const count = s => (s.split(open).length - 1) + (s.split(close).length - 1);
        if (count(source) && count(source) !== count(thai)) { notes.push('รูปแบบวงเล็บข้อความระบบไม่ตรง'); break; }
      }
    }
    if (guide.timeCheck && /\d{1,2}\s*(?::\d{2}|時|시|点|點|h\b|o'?clock)/iu.test(source) && !/\d|โมง|ทุ่ม|นาฬิกา|ตี\s?[๑-๙1-9]/u.test(thai)) {
      notes.push('เวลาในเบาะแสหายไป');
    }
    if (guide.maxRatio && thai.replace(/\s/g, '').length > Math.max(12, source.replace(/\s/g, '').length * lengthRatioLimit(source))) {
      notes.push('คำแปลยาวกว่าต้นฉบับมาก อาจอธิบายเกิน');
    }
    if (guide.punCheck && guide.punCheck.test(source)) notes.push('มุกเล่นคำ ควรให้คนตรวจ');
  }
  for (const term of genreTerms(tone, style, source, glossary)) {
    if (term.check === false || term.sfx) continue;
    if (!targetInThai(term, thai)) notes.push('ศัพท์ประจำแนว “' + term.target.split('/')[0] + '”');
  }
  return [...new Set(notes)];
}

// Source-conditional fixes for frequent machine-translation mistakes. Safe for AI and fallback output.
export function genrePolish(tone, style = {}, source = '', thai = '') {
  let out = String(thai || '');
  const guides = [guideFor(tone)];
  if (style?.blend && style.blend !== 'auto' && style.blend !== tone) guides.push(guideFor(style.blend));
  for (const guide of guides) {
    for (const [when, pattern, replacement] of guide.polish || []) {
      if (!when || when.test(source)) out = out.replace(pattern, replacement);
    }
  }
  return contextualDialogue(source, spokenKorean(source, out.trim(), tone), tone);
}

// Conservative fallback repairs require both a matching source and an identifiable mistranslation.
export function fallbackDialogue(tone, style, source, raw) {
  let text=genrePolish(tone,style,source,raw);
  if (/아직\s*안\s*갔(?:어|어요|니|냐)\s*[?？]/u.test(source)) {
    text=text.replace(/^(พี่|รุ่นพี่)(?:ครับ|ค่ะ|คะ)?\s*ไปแล้วเหรอ[?？]?$/u,'$1 ยังไม่ไปอีกเหรอ?');
  }
  if (/^솔직(?:하게|히)\s*(?:말해|얘기해)\s*(?:줘|주세요|봐)?[.!?。！]?$/u.test(source.trim())) {
    const polite=source.includes('주세요');
    text=text.replace(/^(?:กรุณา|โปรด)(?:ซื่อสัตย์|พูดอย่างซื่อสัตย์)[.!]?$/u,polite?'ช่วยบอกตามตรงหน่อยนะ':'บอกมาตรง ๆ เถอะ');
  }
  if (/^(?:형|오빠|누나|언니)[, ]+\s*나(?:를)?\s*좋아해\s*[?？]$/u.test(source.trim())) {
    text=text.replace(/^พี่(?:ชาย|สาว)\s*คุณชอบ(ฉัน|ผม|เรา)ไหม[?？]?$/u,'พี่ชอบ$1ไหม?');
  }
  if (/^kak\s*[,!]/iu.test(source)) text=text.replace(/^ซิส(?=[\s,!])/u,'พี่');
  if (/^¿?me tomas el pelo[?！!]?$/iu.test(source)) text=text.replace(/คุณล้อเล่นฉันเหรอ/u,'ล้อฉันเล่นรึไง');
  if (/\b(?:cannot|can't) escape\b/iu.test(source)) text=text.replace(/ไม่สามารถหลบหนีได้/gu,'หนีไม่พ้น');
  if (/^好きです[。!！]?$/u.test(source) && ['shojo','bl','gl'].includes(tone))
    text=text.replace(/^ฉันชอบมัน[.]?$/u,'ฉันชอบนะ');
  return naturalDialogue(source,text,tone);
}

// Before a context-free fallback translator, swap known terms for their Thai form.
// Only CJK/Hangul spellings of 2+ characters are swapped; Latin words stay intact.
export function preApplyTerms(text, terms, allowMixed = false) {
  let out = String(text || '');
  for (const term of terms || []) {
    const thai = String(term.target || '').split('/')[0].trim();
    if (!thai) continue;
    for (const rawSource of String(term.source || '').split('|')) {
      const source = rawSource.trim();
      if (source.length < 2 || !/^[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af\s]+$/u.test(source)) continue;
      if (out.includes(source)) {
        out = out.split(source).join(thai);
      } else if (/[\u4e00-\u9fff]/u.test(source)) {
        const simpSource = simplifyHan(source);
        const chars = [...out];
        const simpOut = simplifyHan(out);
        if (simpOut.includes(simpSource) && chars.length === [...simpOut].length) {
          let rebuilt = '';
          let idx = 0;
          while (idx < simpOut.length) {
            const hit = simpOut.indexOf(simpSource, idx);
            if (hit === -1) {
              rebuilt += chars.slice(idx).join('');
              break;
            }
            rebuilt += chars.slice(idx, hit).join('') + thai;
            idx = hit + simpSource.length;
          }
          out = rebuilt;
        }
      }
    }
  }
  // Mixed-script input (Thai glued to untranslated CJK/Hangul) makes MT output gibberish;
  // only keep the swap when no source-script letters remain. Terms are applied after MT instead.
  if (!allowMixed && /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/u.test(out) && /[\u0e00-\u0e7f]/u.test(out)) return String(text || '');
  return out;
}

// Rank likely genres from the source dialogue. Needs repeated evidence.
export function suggestGenres(texts, exclude = []) {
  const lines = (Array.isArray(texts) ? texts : [texts]).map(t => String(t || '')).filter(Boolean);
  const scores = [];
  for (const [tone, guide] of Object.entries(GENRE_GUIDES)) {
    if (!guide.detect || exclude.includes(tone)) continue;
    const hits = lines.filter(line => guide.detect.test(line)).length;
    if (hits >= 2) scores.push({ tone, score: hits });
  }
  return scores.sort((a, b) => b.score - a.score);
}

// Bracketed names that the source and the Thai both mark, e.g. 『火球』 → 『ลูกไฟ』.
export function bracketTerms(bubbles, tone, blend) {
  if (!guideFor(tone).lockTerms && !(blend && guideFor(blend).lockTerms)) return [];
  const found = [];
  for (const b of bubbles || []) {
    for (const [open, close] of BRACKETS.slice(1)) {
      const re = new RegExp(open + '([^' + close + ']{1,24})' + close, 'gu');
      const src = [...String(b.original || '').matchAll(re)].map(m => m[1].trim());
      const th = [...String(b.thai || '').matchAll(re)].map(m => m[1].trim());
      if (src.length === 1 && th.length === 1 && /[ก-๙]/u.test(th[0]) && !/[ก-๙]/u.test(src[0]) &&
          normalizeForMatch(src[0]) !== normalizeForMatch(th[0])) found.push({ source: src[0], target: th[0] });
    }
  }
  return found;
}

// Match only standalone sound effects, never ordinary words inside dialogue.
const soundBank = Object.values(GENRE_GUIDES).flatMap(g => g.terms || []).filter(t=>t.sfx);
export function soundEffect(text) {
  const value=normalizeForMatch(text || '').replace(/[!！.。…~〜]+$/u,'');
  if (!value || value.length>20) return '';
  return soundBank.find(t=>t.source.split('|').some(x=>normalizeForMatch(x)===value))?.target || '';
}
