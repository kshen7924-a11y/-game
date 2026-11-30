import { ClimbStyle, RouteConfig, RouteId } from './types';

export interface SummitQuote {
  line1: string;
  line2: string;
  footnote: string;
}

export interface FirstAscentProfile {
  year: string;
  pioneer: string;
  pioneerEn: string;
  bio: string;
  achievement: string;
}

export const SUMMIT_QUOTES: SummitQuote[] = [
  {
    line1: '山从不许诺归途，',
    line2: '只向步履不停的人，展露云端的全貌。',
    footnote: '翻越岩壁，也翻越曾想松手的自己',
  },
  {
    line1: '你把指尖扣进沉默的岩缝，',
    line2: '群峰便把整片苍穹，托举到你眼前。',
    footnote: '高处无声，唯有风与心跳作答',
  },
  {
    line1: '所谓巅峰，并非征服了哪一座山，',
    line2: '而是在千仞绝壁之上，听见了自己沉稳的呼吸。',
    footnote: '野外攀岩 · 与天地同频',
  },
  {
    line1: '每一步微小的重心转移，',
    line2: '终将在云海尽头，连成一条写给天空的诗行。',
    footnote: '致所有向高处仰望的灵魂',
  },
  {
    line1: '风雪会抹去岩壁上的镁粉，',
    line2: '却抹不掉你曾立于山巅、俯瞰人间的那一刻。',
    footnote: '山在那里，而你已抵达',
  },
];

export const FREE_SOLO_QUOTE: SummitQuote = {
  line1: '无绳、无钉、无退路，',
  line2: '唯有绝对的专注，将绝壁走成了通向苍穹的坦途。',
  footnote: '徒手独攀 · 极致孤勇的见证',
};

export const ONSIGHT_QUOTE: SummitQuote = {
  line1: '未曾试探，未曾跌落，',
  line2: '与陌生岩壁的初次对话，你一气呵成写就巅峰。',
  footnote: '盲攀零坠落 · 与山峰最纯粹的相逢',
};

export const ROUTE_FIRST_ASCENTS: Record<RouteId, FirstAscentProfile> = {
  kids: {
    year: '1933',
    pioneer: '理查德·伦纳德 · 朱尔斯·艾希霍恩',
    pioneerEn: 'Richard Leonard & Jules Eichorn',
    bio: '山脉俱乐部攀岩分部创始人，将现代动态保护技术与花岗岩摩擦脚法引入优胜美地山谷。',
    achievement: '奠定了天鹅岩缓壁作为优胜美地攀岩摇篮的传统，启蒙了数代大岩壁攀登者。',
  },
  intro: {
    year: '1928',
    pioneer: '罗伯特·安德希尔 · 米丽娅姆·奥布莱恩',
    pioneerEn: 'Robert Underhill & Miriam O’Brien',
    bio: '北美现代技术攀岩先驱伉俪，致力于将阿尔卑斯绳组协作理念带入新英格兰花岗岩壁。',
    achievement: '在白马岩脊开辟早期经典缓壁线路，开启了美国东海岸花岗岩板攀登的黄金序幕。',
  },
  beginner: {
    year: '1936',
    pioneer: '摩根·哈里斯 · 肯·亚当 · 奥利夫·戴尔',
    pioneerEn: 'Morgan Harris, Ken Adam & Olive Dyer',
    bio: '优胜美地早期技术攀登探索者，在装备极为简陋的年代勇于向谷底高耸岩壁发起首攻。',
    achievement: '首攀长达十五段的皇家拱门，成为优胜美地山谷史上首条大型多段经典线路。',
  },
  'beginner-plus': {
    year: '1941',
    pioneer: '弗里茨·维斯纳 · 汉斯·克劳斯',
    pioneerEn: 'Fritz Wiessner & Hans Kraus',
    bio: '德裔攀岩传奇与运动医学先驱，以近乎零器械的纯粹自由攀登风格闻名于世。',
    achievement: '在高空悬廊屋檐完成惊世首攀，铸就肖旺根克山脉最具传奇色彩的传统攀标杆。',
  },
  intermediate: {
    year: '1965',
    pioneer: '埃里克·贝克 · 吉姆·布里德韦尔 · 克里斯·弗雷德里克斯',
    pioneerEn: 'Eric Beck, Jim Bridwell & Chris Fredericks',
    bio: '优胜美地黄金时代“石猴”代表人物，以大胆的传统自由攀与先锋审美改写了岩壁历史。',
    achievement: '循半穹顶西南壁蜿蜒突起的天然岩脉开辟蛇脊壁，缔造全球最具辨识度的经典路线之一。',
  },
  'intermediate-plus': {
    year: '1971',
    pioneer: '迈克·韦斯 · 杰夫·洛',
    pioneerEn: 'Mike Weis & Jeff Lowe',
    bio: '北美大岩壁与阿尔卑斯混合攀登革新者，以敏锐的读线眼光挑战宏伟红砂岩绝壁。',
    achievement: '首攀锡安峡谷 360 米垂直红砂岩指缝长墙月光拱壁，见证自由攀登半世纪的飞跃。',
  },
  advanced: {
    year: '1938',
    pioneer: '杰克·杜兰斯 · 哈里森·巴特沃斯',
    pioneerEn: 'Jack Durrance & Harrison Butterworth',
    bio: '美国山地作战与早期传统攀先驱，以冷静的裂隙技术与果敢决断著称。',
    achievement: '仅凭麻绳与手工铁钉在魔鬼塔六棱玄武岩柱间开辟裂隙首攀，成为北美攀岩史经典地标。',
  },
  'advanced-crux': {
    year: '1968',
    pioneer: '汤姆·弗罗斯特 · 桑迪·比尔 · 吉姆·麦卡锡',
    pioneerEn: 'Tom Frost, Sandy Bill & Jim McCarthy',
    bio: '优胜美地大岩壁黄金一代核心成员，兼具卓越的器械设计与纯粹阿尔卑斯探索精神。',
    achievement: '深入加拿大“不可攀登峰群”，在极地寒风中首登被誉为世界最美花岗岩尖塔的莲花塔。',
  },
  'master-1': {
    year: '1938',
    pioneer: '安德尔·赫克迈尔 · 路德维希·弗尔格 · 海因里希·哈勒 · 弗里茨·卡斯帕雷克',
    pioneerEn: 'Heckmair, Vörg, Harrer & Kasparek',
    bio: '德奥两支攀登队在暴雪肆虐的岩壁中途相遇并临时结组，以生死托付诠释高山精神。',
    achievement: '历经三天三夜穿越“白色蜘蛛”雪崩绝壁，攻克阿尔卑斯山脉“最后一道未解难题”艾格峰北壁。',
  },
  'master-2': {
    year: '1931',
    pioneer: '弗朗茨·施密德 · 托尼·施密德',
    pioneerEn: 'Franz Schmid & Toni Schmid',
    bio: '来自慕尼黑的年轻攀登兄弟，为节省旅费骑自行车数百公里奔赴采尔马特山脚。',
    achievement: '顶着冰雹与雷暴完成马特洪峰北壁史诗级首攀，凭此壮举荣获 1932 年奥运会登山金质勋章。',
  },
  'master-3': {
    year: '2015',
    pioneer: '汤米·考德威尔 · 凯文·乔格森',
    pioneerEn: 'Tommy Caldwell & Kevin Jorgeson',
    bio: '当代大岩壁自由攀登双璧，以七年如一日的勘线执念挑战看似无点可抓的酋长岩东壁。',
    achievement: '高空吊帐坚守十九天完成黎明之墙全段自由首攀，树立人类大岩壁攀登的最高丰碑。',
  },
};

export const DAILY_FIRST_ASCENT: FirstAscentProfile = {
  year: '今日首攀',
  pioneer: '未知岩壁开拓者',
  pioneerEn: 'Alpine First Ascent',
  bio: '每一条尚未被命名的山脊，都在等待第一双读懂岩石纹路的手。',
  achievement: '在瞬息万变的今日山壁中独立完成首攀勘线，写下属于此日的第一份登顶记录。',
};

export function getFirstAscentProfile(route: RouteConfig): FirstAscentProfile {
  if (route.isDailyChallenge) return DAILY_FIRST_ASCENT;
  return ROUTE_FIRST_ASCENTS[route.id] ?? DAILY_FIRST_ASCENT;
}

export function selectSummitQuote(
  route: RouteConfig,
  climbStyle: ClimbStyle,
  isFreeSolo: boolean
): SummitQuote {
  if (isFreeSolo) return FREE_SOLO_QUOTE;
  if (climbStyle === 'onsight') return ONSIGHT_QUOTE;
  let hash = 0;
  for (let i = 0; i < route.id.length; i++) {
    hash = (hash * 31 + route.id.charCodeAt(i)) >>> 0;
  }
  return SUMMIT_QUOTES[hash % SUMMIT_QUOTES.length];
}

export function formatClimbDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}分${String(s).padStart(2, '0')}秒`;
}
