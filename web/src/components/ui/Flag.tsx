import { MapPin } from "lucide-react";
import type { Agent } from "../../api/types";
import { lang } from "../../i18n";

// Every flag is its own small SVG file, fetched only when a host needs it.
const files = import.meta.glob<string>("/node_modules/country-flag-icons/3x2/*.svg", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

const urls = new Map<string, string>();
for (const [path, url] of Object.entries(files)) {
  const code = path.slice(path.lastIndexOf("/") + 1, -4);
  if (/^[A-Z]{2}$/.test(code)) {
    urls.set(code, url);
  }
}

// Keywords are matched as substrings of the host group, so "东京 A 区" or
// "hk-bgp" both resolve. Order matters: more specific names come first.
const keywords: [string, string][] = [
  ["香港", "HK"],
  ["hong kong", "HK"],
  ["hongkong", "HK"],
  ["澳门", "MO"],
  ["macau", "MO"],
  ["台湾", "TW"],
  ["台北", "TW"],
  ["taipei", "TW"],
  ["taiwan", "TW"],
  ["日本", "JP"],
  ["东京", "JP"],
  ["大阪", "JP"],
  ["tokyo", "JP"],
  ["osaka", "JP"],
  ["japan", "JP"],
  ["韩国", "KR"],
  ["首尔", "KR"],
  ["seoul", "KR"],
  ["korea", "KR"],
  ["新加坡", "SG"],
  ["singapore", "SG"],
  ["马来西亚", "MY"],
  ["吉隆坡", "MY"],
  ["malaysia", "MY"],
  ["泰国", "TH"],
  ["曼谷", "TH"],
  ["bangkok", "TH"],
  ["越南", "VN"],
  ["vietnam", "VN"],
  ["菲律宾", "PH"],
  ["马尼拉", "PH"],
  ["manila", "PH"],
  ["印尼", "ID"],
  ["印度尼西亚", "ID"],
  ["雅加达", "ID"],
  ["jakarta", "ID"],
  ["印度", "IN"],
  ["孟买", "IN"],
  ["mumbai", "IN"],
  ["india", "IN"],
  ["迪拜", "AE"],
  ["dubai", "AE"],
  ["土耳其", "TR"],
  ["伊斯坦布尔", "TR"],
  ["istanbul", "TR"],
  ["德国", "DE"],
  ["法兰克福", "DE"],
  ["柏林", "DE"],
  ["frankfurt", "DE"],
  ["germany", "DE"],
  ["英国", "GB"],
  ["伦敦", "GB"],
  ["london", "GB"],
  ["法国", "FR"],
  ["巴黎", "FR"],
  ["paris", "FR"],
  ["france", "FR"],
  ["荷兰", "NL"],
  ["阿姆斯特丹", "NL"],
  ["amsterdam", "NL"],
  ["netherlands", "NL"],
  ["瑞士", "CH"],
  ["苏黎世", "CH"],
  ["zurich", "CH"],
  ["瑞典", "SE"],
  ["斯德哥尔摩", "SE"],
  ["stockholm", "SE"],
  ["芬兰", "FI"],
  ["赫尔辛基", "FI"],
  ["helsinki", "FI"],
  ["波兰", "PL"],
  ["华沙", "PL"],
  ["warsaw", "PL"],
  ["西班牙", "ES"],
  ["马德里", "ES"],
  ["madrid", "ES"],
  ["意大利", "IT"],
  ["米兰", "IT"],
  ["milan", "IT"],
  ["俄罗斯", "RU"],
  ["莫斯科", "RU"],
  ["moscow", "RU"],
  ["美国", "US"],
  ["洛杉矶", "US"],
  ["硅谷", "US"],
  ["圣何塞", "US"],
  ["纽约", "US"],
  ["西雅图", "US"],
  ["芝加哥", "US"],
  ["达拉斯", "US"],
  ["弗吉尼亚", "US"],
  ["los angeles", "US"],
  ["new york", "US"],
  ["seattle", "US"],
  ["silicon valley", "US"],
  ["san jose", "US"],
  ["usa", "US"],
  ["加拿大", "CA"],
  ["多伦多", "CA"],
  ["温哥华", "CA"],
  ["toronto", "CA"],
  ["canada", "CA"],
  ["巴西", "BR"],
  ["圣保罗", "BR"],
  ["sao paulo", "BR"],
  ["brazil", "BR"],
  ["澳大利亚", "AU"],
  ["澳洲", "AU"],
  ["悉尼", "AU"],
  ["墨尔本", "AU"],
  ["sydney", "AU"],
  ["australia", "AU"],
  ["南非", "ZA"],
  ["约翰内斯堡", "ZA"],
  ["johannesburg", "ZA"],
  ["中国", "CN"],
  ["上海", "CN"],
  ["北京", "CN"],
  ["广州", "CN"],
  ["深圳", "CN"],
  ["杭州", "CN"],
  ["成都", "CN"],
  ["西安", "CN"],
  ["南京", "CN"],
  ["武汉", "CN"],
  ["天津", "CN"],
  ["重庆", "CN"],
  ["贵阳", "CN"],
  ["青岛", "CN"],
  ["厦门", "CN"],
  ["shanghai", "CN"],
  ["beijing", "CN"],
  ["china", "CN"],
];

export function regionCode(region: string): string | null {
  const s = region.trim().toLowerCase();
  if (!s) {
    return null;
  }
  const iso = s.slice(0, 2).toUpperCase();
  if ((s.length === 2 || /^[a-z]{2}[-_\s]/.test(s)) && urls.has(iso)) {
    return iso;
  }
  for (const [k, code] of keywords) {
    if (s.includes(k)) {
      return code;
    }
  }
  return null;
}

// hostRegion picks the country to show for a host: the one set by hand,
// then the one detected from its IP, then a place named in its group or name.
export function hostRegion(a: Pick<Agent, "region" | "country" | "group" | "name">): string | null {
  for (const code of [a.region, a.country]) {
    if (code && urls.has(code)) {
      return code;
    }
  }
  return regionCode(a.group) ?? regionCode(a.name);
}

let names: Intl.DisplayNames | null = null;

export function regionName(code: string): string {
  try {
    names ??= new Intl.DisplayNames([lang], { type: "region" });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

// regionCodes lists every country with a flag, sorted by its local name.
export function regionCodes(): string[] {
  return [...urls.keys()].sort((a, b) => regionName(a).localeCompare(regionName(b), lang));
}

export function Flag({ code, size = 14 }: { code: string | null; size?: number }) {
  const url = code ? urls.get(code) : undefined;
  if (!url) {
    return <MapPin size={size - 2} className="flag-fallback" />;
  }
  return <img className="flag" src={url} alt={code ?? ""} width={Math.round(size * 1.5)} height={size} loading="lazy" />;
}

// HostRegion is the flag and place label shown beside a host: its group,
// or the country name when it has no group.
export function HostRegion({ agent, size = 11 }: { agent: Agent; size?: number }) {
  const code = hostRegion(agent);
  if (!code && !agent.group) {
    return null;
  }
  return (
    <>
      <span data-tip={code ? regionName(code) : undefined} style={{ display: "inline-flex" }}>
        <Flag code={code} size={size} />
      </span>
      {agent.group || (code && regionName(code))}
    </>
  );
}
