import type { ChannelBalanceConfig, ChannelDetail, WireProtocol } from '@/api/channel';
import { protocolMaskForWireProtocol } from '@/lib/protocol';

function copyModelDiscovery(value: ChannelDetail['model_metadata'][number]): ChannelDetail['model_metadata'][number] {
    return { ...value, metadata: JSON.parse(JSON.stringify(value.metadata)) };
}

function copyBalanceConfig(value: Partial<ChannelBalanceConfig>): ChannelBalanceConfig {
    const divisor = value.divisor === undefined ? 1 : value.divisor;
    if (typeof divisor !== 'number' || !Number.isFinite(divisor) || divisor <= 0) throw new Error('balance_invalid_divisor');
    return {
        url: String(value.url ?? '').trim().slice(0, 2048),
        json_path: String(value.json_path ?? '$.balance').trim().slice(0, 256),
        key_source: value.key_source === 'manual' || value.key_source === 'access_token' ? value.key_source : 'saved',
        key_name: String(value.key_name ?? '').trim().slice(0, 256),
        divisor,
    };
}

// ChannelFormState 是渠道表单的全部可编辑内容。
// 全按名称组织而不存主键: 后端凭据与模型都按名称匹配增删改, 而新建渠道和新加模型时主键尚不存在。
export type ChannelFormState = {
    name: string;
    dialect: ChannelDetail['dialect'];
    base_url: string;
    default_protocol: WireProtocol;
    enabled: boolean;
    max_concurrent_requests: number;
    handoff_skill_enabled: boolean;
    fixed_subsession_skill_enabled: boolean;
    handoff_max_turns: number;
    handoff_max_tokens: number;
    proxy: boolean;
    openai_chat_completion_path: string;
    openai_response_path: string;
    anthropic_message_path: string;
    openai_image_generation_path: string;
    openai_image_edit_path: string;
    keys: { name: string; key: string; enabled: boolean }[];
    models: string[];
    model_display_names: Map<string, string>;
    model_protocols: Map<string, WireProtocol | null>;
    model_metadata: ChannelDetail['model_metadata'];
    grants: Map<string, number>; // 键为 grantKey(模型名, 凭据名), 值为 Protocol 位掩码。
    custom_header: ChannelDetail['custom_header'];
    channel_proxy: string;
    param_override: string;
    match_regex: string;
    balance_config?: ChannelBalanceConfig;
};

// grantKey 生成授权在状态里的键; 分隔符取 \0, 模型名与凭据名都不会含它。
export function grantKey(modelName: string, keyName: string) {
    return `${modelName}\0${keyName}`;
}

// probeTargetKeys 给出一次「刷新模型」应当探测的凭据名。
// keyName 非空表示模型页选定了单个凭据, 只探它; 为空表示「全部凭据」模式,
// 此时必须逐个凭据都探一遍: 只探第一个的话, 新拉到的模型只会挂在第一个凭据上,
// 后续「分组」就只会带进一个 key —— 多凭据渠道下表现为"同一个模型只分了一个凭据进组"。
// 没填 Key 的凭据跳过, 避免发空请求。
export function probeTargetKeys(keys: { name: string; key: string }[], keyName: string) {
    if (keyName) return [keyName];
    return keys.filter((k) => k.key.trim() !== '').map((k) => k.name);
}

// addModelGrantKeys 给出「新增模型」应当补授权的凭据名。
// 与探测同一口径: 全部凭据模式下要覆盖全部凭据, 单选模式下只给选中的那个。
export function addModelGrantKeys(keyNames: string[], isAllKeys: boolean, selectedKey: string) {
    return isAllKeys ? keyNames : [selectedKey];
}

export function addModelGrants(
    state: Pick<ChannelFormState, 'grants' | 'default_protocol'>,
    modelName: string,
    keyNames: string[],
) {
    const grants = new Map(state.grants);
    const defaultMask = protocolMaskForWireProtocol(state.default_protocol);
    for (const keyName of keyNames) {
        const mapKey = grantKey(modelName, keyName);
        grants.set(mapKey, (grants.get(mapKey) ?? 0) || defaultMask);
    }
    return grants;
}

export const emptyFormState: ChannelFormState = {
    name: '',
    dialect: 'generic',
    base_url: '',
    default_protocol: 'openai-chat-completions',
    enabled: true,
    max_concurrent_requests: 0,
    handoff_skill_enabled: false,
    fixed_subsession_skill_enabled: false,
    handoff_max_turns: 100,
    handoff_max_tokens: 250_000,
    proxy: false,
    openai_chat_completion_path: '/v1/chat/completions',
    openai_response_path: '/v1/responses',
    anthropic_message_path: '/v1/messages',
    openai_image_generation_path: '/v1/images/generations',
    openai_image_edit_path: '/v1/images/edits',
    keys: [],
    models: [],
    model_display_names: new Map(),
    model_protocols: new Map(),
    model_metadata: [],
    grants: new Map(),
    custom_header: [],
    channel_proxy: '',
    param_override: '',
    match_regex: '',
};

// fromChannel 把渠道完整配置还原为表单状态; 授权读写都按名称, 直接建索引即可。
export function fromChannel(channel: ChannelDetail): ChannelFormState {
    return {
        name: channel.name,
        dialect: channel.dialect,
        base_url: channel.base_url,
        default_protocol: channel.default_protocol ?? 'openai-chat-completions',
        enabled: channel.enabled,
        max_concurrent_requests: Number.isSafeInteger(channel.max_concurrent_requests) && Number(channel.max_concurrent_requests) >= 0 ? Number(channel.max_concurrent_requests) : 0,
        handoff_skill_enabled: channel.handoff_skill_enabled === true,
        fixed_subsession_skill_enabled: channel.fixed_subsession_skill_enabled === true,
        handoff_max_turns: Number.isSafeInteger(channel.handoff_max_turns) && Number(channel.handoff_max_turns) >= 5 ? Number(channel.handoff_max_turns) : 100,
        handoff_max_tokens: Number.isSafeInteger(channel.handoff_max_tokens) && Number(channel.handoff_max_tokens) > 0 ? Number(channel.handoff_max_tokens) : 250_000,
        proxy: channel.proxy,
        openai_chat_completion_path: channel.openai_chat_completion_path,
        openai_response_path: channel.openai_response_path,
        anthropic_message_path: channel.anthropic_message_path,
        openai_image_generation_path: channel.openai_image_generation_path,
        openai_image_edit_path: channel.openai_image_edit_path,
        keys: channel.keys.map(({ name, key, enabled }) => ({ name, key, enabled })),
        models: [...channel.models],
        model_display_names: new Map(channel.models.map((name) => [name, channel.model_display_names?.find((entry) => entry.name === name)?.display_name ?? ''])),
        model_protocols: new Map(channel.models.map((name) => [name, channel.model_protocols?.find((entry) => entry.name === name)?.protocol_override ?? null])),
        model_metadata: channel.model_metadata.map(copyModelDiscovery),
        grants: new Map(channel.grants.map((g) => [grantKey(g.model_name, g.key_name), g.protocols])),
        custom_header: channel.custom_header,
        channel_proxy: channel.channel_proxy,
        param_override: channel.param_override,
        match_regex: channel.match_regex,
        ...(channel.balance_config === undefined ? {} : { balance_config: copyBalanceConfig(channel.balance_config) }),
    };
}

// toChannelConfig 生成渠道自身的配置字段, 提交与探测共用。
// 探测只用得上其中的地址, 路径, 代理与过滤表达式, 但必须与保存后生效的完全一致, 故由同一处给出。
export function toChannelConfig(state: ChannelFormState) {
    return {
        name: state.name.trim(),
        dialect: state.dialect,
        enabled: state.enabled,
        max_concurrent_requests: state.max_concurrent_requests,
        base_url: state.base_url.trim(),
        default_protocol: state.default_protocol,
        openai_chat_completion_path: state.openai_chat_completion_path.trim(),
        openai_response_path: state.openai_response_path.trim(),
        anthropic_message_path: state.anthropic_message_path.trim(),
        openai_image_generation_path: state.openai_image_generation_path.trim(),
        openai_image_edit_path: state.openai_image_edit_path.trim(),
        proxy: state.proxy,
        custom_header: state.custom_header.filter((h) => h.header_key.trim() && h.header_value !== ''),
        channel_proxy: state.channel_proxy.trim(),
        param_override: state.param_override.trim(),
        match_regex: state.match_regex.trim(),
    };
}

// toChannelDetail 把表单状态还原为提交用的完整配置; 创建时 id 取 0, 由后端分配。
// 读写同构, 提交即全量: 无需与原渠道逐字段比对, 表单本就一次给出完整配置。
// 协议位为空的条目不是授权, 在此丢弃。
export function toChannelDetail(state: ChannelFormState, id: number): ChannelDetail {
    return {
        ...toChannelConfig(state),
        id,
        handoff_skill_enabled: state.handoff_skill_enabled,
        fixed_subsession_skill_enabled: state.fixed_subsession_skill_enabled,
        handoff_max_turns: state.handoff_max_turns,
        handoff_max_tokens: state.handoff_max_tokens,
        ...(state.balance_config === undefined ? {} : { balance_config: copyBalanceConfig(state.balance_config) }),
        keys: state.keys.map(({ name, key, enabled }) => ({ name: name.trim(), key: key.trim(), enabled })),
        models: [...state.models],
        model_display_names: state.models.map((name) => ({ name, display_name: state.model_display_names.get(name) ?? '' })),
        model_protocols: state.models.map((name) => ({ name, protocol_override: state.model_protocols.get(name) ?? null })),
        model_metadata: state.model_metadata.filter(model => state.models.includes(model.name)).map(copyModelDiscovery),
        grants: [...state.grants]
            .filter(([, protocols]) => protocols !== 0)
            .map(([mapKey, protocols]) => {
                const [model_name, key_name] = mapKey.split('\0');
                return { model_name, key_name, protocols };
            }),
    };
}
