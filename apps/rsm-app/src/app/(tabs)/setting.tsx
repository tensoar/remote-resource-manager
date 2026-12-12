import React, {useEffect, useMemo, useRef, useState} from "react";
import type {JSX} from "react";
import {
    Modal,
    PanResponder,
    Platform,
    Pressable,
    ScrollView,
    StatusBar,
    TextInput,
    useWindowDimensions,
    View
} from "react-native";
import {Card, Separator, Typography} from "heroui-native";
import AppButton from "@/components/AppButton";
import {useAgent} from "@/hooks/useAgent";
import {useSettings, LAYOUT_WIDTH_MAX, LAYOUT_WIDTH_MIN} from "@/hooks/useSettings";
import type {OverviewColumns} from "@/hooks/useSettings";
import {WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";
import {RestHub, IAgentCredentialDraft} from "@/rest";
import {MessageHub} from "@/util";
import {IAgent} from "@rsm/shared-all";
import {Copy, Fingerprint, LogOut, Pencil, Plus, Power, PowerOff, Server, Settings as SettingsIcon, Trash2, User, X, SlidersHorizontal, type LucideIcon} from "lucide-react-native";
import {ActionMenu, RowMenuButton} from "@/components/ActionMenu";
import {useAuth} from "@/hooks/useAuth";

interface AgentForm {
    name: string;
    ip: string;
    port: string;
    webdavUsername: string;
    webdavPassword: string;
}

const emptyForm: AgentForm = {
    name: '', ip: '', port: '16700',
    webdavUsername: '', webdavPassword: '',
};

type SettingTabKey = 'general' | 'clients' | 'account';

const SETTING_TABS: {key: SettingTabKey; label: string; icon: LucideIcon}[] = [
    {key: 'general', label: '常规', icon: SlidersHorizontal},
    {key: 'clients', label: '客户端', icon: Server},
    {key: 'account', label: '账号', icon: User},
];

function SettingsDivider() {
    return <View style={{height: 1, backgroundColor: '#eef1f5', marginHorizontal: 16}} />;
}

const CLIENT_COLUMNS = [
    {key: 'name', label: '名称', width: 180, grow: 1},
    {key: 'token', label: '令牌', width: 250, grow: 1.5},
    {key: 'fingerprint', label: '指纹', width: 210, grow: 1.5},
    {key: 'registered', label: '注册状态', width: 100, grow: 0},
    {key: 'disabled', label: '启用状态', width: 100, grow: 0},
    {key: 'docker', label: 'Docker', width: 90, grow: 0},
    {key: 'actions', label: '操作', width: 80, grow: 0},
] as const;
const CLIENT_TABLE_W = CLIENT_COLUMNS.reduce((a, c) => a + c.width, 0);

/** 列宽：固定列用 width；可伸缩列以基准宽度为 flexBasis，宽屏时按权重分配剩余空间 */
function clientCellStyle(width: number, grow: number) {
    return grow > 0 ? {flexGrow: grow, flexBasis: width, flexShrink: 0, minWidth: width} : {width};
}

function ClientHeaderCell({width, grow = 0, children}: {width: number; grow?: number; children: React.ReactNode}) {
    return (
        <View style={{...clientCellStyle(width, grow), paddingHorizontal: 10, justifyContent: 'center'}}>
            <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 15}}>{children}</Typography>
        </View>
    );
}

function ClientCell({width, grow = 0, children}: {width: number; grow?: number; children: React.ReactNode}) {
    return (
        <View style={{...clientCellStyle(width, grow), paddingHorizontal: 10, justifyContent: 'center', minWidth: grow > 0 ? width : 0}}>
            {children}
        </View>
    );
}

function StatusBadge({active, label, activeColor = '#16a34a'}: {active: boolean; label: string; activeColor?: string}) {
    return (
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 5}}>
            <View style={{width: 7, height: 7, borderRadius: 4, backgroundColor: active ? activeColor : '#cbd5e1'}} />
            <Typography className="text-gray-600" style={{fontSize: 11, lineHeight: 15}}>{label}</Typography>
        </View>
    );
}

function TableAction({title, color, onPress, children}: {
    title: string; color: string; onPress: () => void; children: React.ReactNode;
}) {
    const [hovered, setHovered] = useState(false);
    return (
        <View style={{position: 'relative', zIndex: hovered ? 20 : 0}}>
            <Pressable
                onPress={onPress}
                hitSlop={4}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                style={{
                    width: 30, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: hovered ? '#eef2f7' : 'transparent',
                }}
            >
                {children}
            </Pressable>
            {hovered && (
                <View pointerEvents="none" style={{
                    position: 'absolute', right: 0, top: -28,
                    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6,
                    backgroundColor: 'rgba(15,23,42,0.92)', zIndex: 30,
                }}>
                    <Typography style={{color: '#ffffff', fontSize: 10, lineHeight: 14}}>{title}</Typography>
                </View>
            )}
        </View>
    );
}

interface ConfirmState {
    title: string;
    message: string;
    confirmText: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
}

/** 统一的二次确认弹窗（Web / 原生行为一致，只在内存中渲染一个实例） */
function ConfirmDialog({state, busy, onCancel, onConfirm}: {
    state: ConfirmState | null; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
    return (
        <Modal visible={!!state} transparent animationType="fade" onRequestClose={onCancel}>
            <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 20}}>
                <View style={{width: '100%', maxWidth: 400, backgroundColor: '#ffffff', borderRadius: 12, padding: 18, gap: 10}}>
                    <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>{state?.title}</Typography>
                    <Typography className="text-gray-600" style={{fontSize: 12, lineHeight: 18}}>{state?.message}</Typography>
                    <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4}}>
                        <Pressable
                            onPress={onCancel}
                            disabled={busy}
                            style={{height: 30, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f5f8', opacity: busy ? 0.6 : 1}}
                        >
                            <Typography className="text-gray-500" style={{fontSize: 12}}>取消</Typography>
                        </Pressable>
                        <Pressable
                            onPress={onConfirm}
                            disabled={busy}
                            style={{
                                height: 30, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
                                backgroundColor: state?.danger ? '#fee2e2' : '#e0ebff', opacity: busy ? 0.6 : 1,
                            }}
                        >
                            <Typography
                                className={state?.danger ? 'font-medium text-red-600' : 'font-medium text-blue-600'}
                                style={{fontSize: 12}}
                            >
                                {busy ? '处理中...' : (state?.confirmText || '确认')}
                            </Typography>
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

function SectionTitle({icon, title, subtitle}: {icon: React.ReactNode; title: string; subtitle?: string}) {
    return (
        <View className="flex flex-row items-center gap-2.5">
            <View style={{width: 30, height: 30, borderRadius: 9, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center'}}>
                {icon}
            </View>
            <View>
                <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>{title}</Typography>
                {subtitle ? <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>{subtitle}</Typography> : null}
            </View>
        </View>
    );
}

/** 宽度滑块：Web 点击/拖拽，移动端手势拖动 */
function WidthSlider({value, min, max, step, onChange}: {
    value: number; min: number; max: number; step: number; onChange: (v: number) => void;
}) {
    const widthRef = useRef(0);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const update = (x: number) => {
        const w = widthRef.current;
        if (!w) return;
        const ratio = Math.min(1, Math.max(0, x / w));
        const raw = min + ratio * (max - min);
        onChangeRef.current(Math.round(raw / step) * step);
    };

    const pan = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: e => update(e.nativeEvent.locationX),
        onPanResponderMove: e => update(e.nativeEvent.locationX),
    }), []);

    const pct = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

    return (
        <View style={{gap: 6}}>
            <View
                onLayout={e => {
                    widthRef.current = e.nativeEvent.layout.width;
                }}
                {...pan.panHandlers}
                style={{height: 30, justifyContent: 'center'}}
            >
                <View style={{height: 5, borderRadius: 3, backgroundColor: '#e8e8e8'}} />
                <View style={{position: 'absolute', left: 0, width: `${pct}%`, height: 5, borderRadius: 3, backgroundColor: '#3b82f6'}} />
                <View
                    style={{
                        position: 'absolute', left: `${pct}%`, marginLeft: -8, width: 16, height: 16, borderRadius: 8,
                        backgroundColor: '#ffffff', borderWidth: 2, borderColor: '#3b82f6',
                        shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: {width: 0, height: 1},
                    }}
                />
            </View>
            <View className="flex flex-row justify-between">
                <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>{min}px</Typography>
                <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>{max}px</Typography>
            </View>
        </View>
    );
}

export default function Setting(): JSX.Element {
    const {agents, refresh, selectedAgentId, selectAgent} = useAgent();
    const {settings, setLayoutWidth, setDefaultWindowMs, setOverviewColumns} = useSettings();
    const {user, logout} = useAuth();
    const {width: windowWidth, height: windowHeight} = useWindowDimensions();
    const narrow = windowWidth < 700;
    const [activeTab, setActiveTab] = useState<SettingTabKey>('general');
    const [form, setForm] = useState<AgentForm>(emptyForm);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [showForm, setShowForm] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [draft, setDraft] = useState<IAgentCredentialDraft | null>(null);
    const [validityMinutes, setValidityMinutes] = useState('20');
    const [savingValidity, setSavingValidity] = useState(false);
    const [pwdForm, setPwdForm] = useState({old: '', next: '', confirm: ''});
    const [changingPwd, setChangingPwd] = useState(false);
    /** 客户端列表可用宽度：宽屏时表格撑满容器，窄屏时保持最小宽度并横向滚动 */
    const [clientTableWidth, setClientTableWidth] = useState(CLIENT_TABLE_W);
    /** 二次确认弹窗（全局只渲染一个实例，避免重复弹出） */
    const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
    const [confirming, setConfirming] = useState(false);
    /** 三点操作菜单：当前展开的客户端及按钮位置 */
    const [actionMenu, setActionMenu] = useState<{agent: IAgent; x: number; y: number; width: number; height: number} | null>(null);

    const runConfirm = async () => {
        if (!confirmState || confirming) return;
        setConfirming(true);
        try {
            await confirmState.onConfirm();
        } finally {
            setConfirming(false);
            setConfirmState(null);
        }
    };

    useEffect(() => {
        let alive = true;
        (async () => {
            const res = await RestHub.getSettings();
            if (alive && res.isOk() && res.data) {
                setValidityMinutes(String(res.data.agentValidityMinutes));
            }
        })();
        return () => {
            alive = false;
        };
    }, []);

    const saveValidity = async () => {
        const minutes = parseInt(validityMinutes, 10);
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
            MessageHub.emitNotifier('error', '有效期需在 1 - 1440 分钟之间');
            return;
        }
        setSavingValidity(true);
        try {
            const res = await RestHub.updateSettings({agentValidityMinutes: minutes});
            if (res.isOk() && res.data) {
                setValidityMinutes(String(res.data.agentValidityMinutes));
                MessageHub.emitNotifier('info', '已保存');
            } else {
                MessageHub.emitNotifier('error', res.msg);
            }
        } finally {
            setSavingValidity(false);
        }
    };

    const resetForm = () => {
        setForm(emptyForm);
        setEditingId(null);
        setDraft(null);
    };

    const closeForm = () => {
        setShowForm(false);
        resetForm();
    };

    const openEditForm = (agent: IAgent) => {
        setEditingId(agent.id!);
        setDraft(null);
        setForm({
            name: agent.name,
            ip: agent.ip,
            port: String(agent.port),
            webdavUsername: agent.webdavUsername || '',
            webdavPassword: '',
        });
        setShowForm(true);
    };

    /** 添加客户端：先生成凭据草稿并展示，确认后才写入数据库 */
    const openAddForm = async () => {
        if (generating) return;
        setGenerating(true);
        try {
            const res = await RestHub.generateAgentCredentials();
            if (!res.isOk() || !res.data) {
                MessageHub.emitNotifier('error', res.msg || '生成客户端凭据失败');
                return;
            }
            resetForm();
            setDraft(res.data);
            setShowForm(true);
        } finally {
            setGenerating(false);
        }
    };

    const copyText = async (text: string, label: string) => {
        try {
            const clipboard = (globalThis as any).navigator?.clipboard;
            if (clipboard?.writeText) {
                await clipboard.writeText(text);
                MessageHub.emitNotifier('info', `${label}已复制`);
                return;
            }
        } catch {
            // 忽略复制失败，提示手动复制
        }
        MessageHub.emitNotifier('info', '当前环境不支持自动复制，请长按内容手动复制');
    };

    const submit = async () => {
        if (!form.name.trim() || !form.ip.trim() || !form.port.trim()) {
            MessageHub.emitNotifier('error', '请填写名称、IP 和端口');
            return;
        }
        const port = parseInt(form.port, 10);
        if (isNaN(port) || port <= 0) {
            MessageHub.emitNotifier('error', '端口无效');
            return;
        }
        if (!editingId && !draft) {
            MessageHub.emitNotifier('error', '客户端凭据已失效，请重新生成');
            return;
        }
        const payload: Partial<IAgent> = {
            name: form.name.trim(),
            ip: form.ip.trim(),
            port,
            webdavUsername: form.webdavUsername.trim(),
            webdavPassword: form.webdavPassword,
        };
        const res = editingId
            ? await RestHub.updateAgent({...payload, id: editingId})
            : await RestHub.addAgent({...payload, draftId: draft!.draftId});
        if (res.isOk()) {
            MessageHub.emitNotifier('info', editingId ? '已更新' : '已添加');
            closeForm();
            await refresh();
        } else {
            MessageHub.emitNotifier('error', res.msg);
        }
    };

    const handleDelete = (agent: IAgent) => {
        setConfirmState({
            title: '删除客户端',
            message: `确定删除客户端 ${agent.name} 吗？此操作不可恢复。`,
            confirmText: '删除',
            danger: true,
            onConfirm: async () => {
                const res = await RestHub.deleteAgent(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', '已删除');
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', res.msg);
                }
            },
        });
    };

    const handleClearFingerprint = (agent: IAgent) => {
        setConfirmState({
            title: '清除指纹',
            message: `将清除 ${agent.name} 的指纹并同时踢出，下次注册会重新信任该客户端。`,
            confirmText: '确认清除',
            danger: true,
            onConfirm: async () => {
                const res = await RestHub.clearAgentFingerprint(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', '指纹已清除并踢出');
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', res.msg);
                }
            },
        });
    };

    const handleKick = (agent: IAgent) => {
        setConfirmState({
            title: '踢出客户端',
            message: `确定将 ${agent.name} 踢出吗？客户端会自动重新注册。`,
            confirmText: '踢出',
            danger: true,
            onConfirm: async () => {
                const res = await RestHub.kickAgent(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', '已踢出，等待客户端重新注册');
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', res.msg);
                }
            },
        });
    };

    const handleToggleDisabled = (agent: IAgent) => {
        const nextDisabled = !agent.disabled;
        setConfirmState({
            title: nextDisabled ? '禁用客户端' : '启用客户端',
            message: nextDisabled
                ? `禁用后 ${agent.name} 将无法登录、注册和上报数据，确定禁用吗？`
                : `确定重新启用 ${agent.name} 吗？`,
            confirmText: nextDisabled ? '禁用' : '启用',
            danger: nextDisabled,
            onConfirm: async () => {
                const res = await RestHub.updateAgent({id: agent.id!, disabled: nextDisabled});
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', nextDisabled ? '已禁用' : '已启用');
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', res.msg);
                }
            },
        });
    };

    const submitPassword = async () => {
        if (!pwdForm.old || !pwdForm.next) {
            MessageHub.emitNotifier('error', '请填写原密码和新密码');
            return;
        }
        if (pwdForm.next.length < 6) {
            MessageHub.emitNotifier('error', '新密码长度不能少于 6 位');
            return;
        }
        if (pwdForm.next !== pwdForm.confirm) {
            MessageHub.emitNotifier('error', '两次输入的新密码不一致');
            return;
        }
        setChangingPwd(true);
        try {
            const res = await RestHub.changePassword(pwdForm.old, pwdForm.next);
            if (res.isOk()) {
                MessageHub.emitNotifier('info', '密码已修改');
                setPwdForm({old: '', next: '', confirm: ''});
            } else {
                MessageHub.emitNotifier('error', res.msg);
            }
        } finally {
            setChangingPwd(false);
        }
    };

    const windowOptions = WINDOW_OPTIONS.filter(o => !o.custom);

    return (
        <View className={"flex-1 w-full pb-4"} style={{marginTop: (StatusBar.currentHeight || 10) - 10}}>
            <Card className="flex-1" style={{borderRadius: 16, padding: 0, overflow: 'hidden'}}>
                <View style={{flexDirection: 'row', flex: 1}}>
                    {/* 侧边标签：与内容一起集成在大卡片中 */}
                    <View style={{
                        width: narrow ? 96 : 168,
                        backgroundColor: '#fafbfc',
                        borderRightWidth: 1,
                        borderRightColor: '#eef1f5',
                        paddingHorizontal: narrow ? 8 : 12,
                        paddingVertical: 14,
                        gap: 4,
                    }}>
                        <Typography className="font-semibold text-gray-800" style={{fontSize: narrow ? 16 : 18, lineHeight: 24, paddingHorizontal: 4, marginBottom: 6}}>
                            设置
                        </Typography>
                        {SETTING_TABS.map(item => {
                            const Icon = item.icon;
                            const active = activeTab === item.key;
                            return (
                                <Pressable
                                    key={item.key}
                                    onPress={() => setActiveTab(item.key)}
                                    style={{
                                        flexDirection: 'row', alignItems: 'center', gap: 8,
                                        paddingVertical: 10, paddingHorizontal: narrow ? 8 : 12, borderRadius: 9,
                                        backgroundColor: active ? '#eef2f7' : 'transparent',
                                    }}
                                >
                                    <Icon size={16} color={active ? '#2563eb' : '#94a3b8'} />
                                    <Typography
                                        className={active ? 'text-gray-900 font-medium' : 'text-gray-500'}
                                        style={{fontSize: narrow ? 11 : 13, lineHeight: 16}}
                                    >
                                        {item.label}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>

                    <ScrollView className="flex-1 web-scroll-overlay" contentContainerStyle={{paddingBottom: 24}} showsVerticalScrollIndicator={false}>
            {activeTab === 'general' && (
            <View>
                <View style={{padding: 16, paddingBottom: 12}}>
                    <SectionTitle icon={<SettingsIcon size={16} color="#2563eb" />} title="常规" subtitle="界面与图表默认行为" />
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <View className="flex flex-row items-center justify-between">
                        <View className="flex flex-row items-center gap-2">
                            <SlidersHorizontal size={14} color="#64748b" />
                            <Typography className="text-gray-700" style={{fontSize: 13, lineHeight: 18}}>主题布局宽度</Typography>
                        </View>
                        <Typography className="font-semibold text-blue-600" style={{fontSize: 13, lineHeight: 18}}>{settings.layoutWidth}px</Typography>
                    </View>
                    <WidthSlider
                        value={settings.layoutWidth}
                        min={LAYOUT_WIDTH_MIN}
                        max={LAYOUT_WIDTH_MAX}
                        step={50}
                        onChange={setLayoutWidth}
                    />
                    <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                        控制页面内容区域的最大宽度，窄屏下自动填满可用空间。
                    </Typography>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <Typography className="text-gray-700" style={{fontSize: 13, lineHeight: 18}}>默认时间窗口</Typography>
                    <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                        {windowOptions.map(opt => {
                            const active = settings.defaultWindowMs === opt.ms;
                            return (
                                <Pressable
                                    key={opt.ms}
                                    onPress={() => setDefaultWindowMs(opt.ms)}
                                    style={{
                                        paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8,
                                        backgroundColor: active ? '#e0ebff' : '#f3f5f8',
                                    }}
                                >
                                    <Typography className={active ? 'text-blue-600 font-medium' : 'text-gray-600'} style={{fontSize: 12, lineHeight: 16}}>
                                        {opt.label}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>
                    <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                        进入概览页时默认选中的时间窗口。
                    </Typography>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <Typography className="text-gray-700" style={{fontSize: 13, lineHeight: 18}}>概览显示样式</Typography>
                    <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                        {([{value: 'double', label: '双列'}, {value: 'single', label: '单列'}] as {value: OverviewColumns; label: string}[]).map(opt => {
                            const active = settings.overviewColumns === opt.value;
                            return (
                                <Pressable
                                    key={opt.value}
                                    onPress={() => setOverviewColumns(opt.value)}
                                    style={{
                                        paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8,
                                        backgroundColor: active ? '#e0ebff' : '#f3f5f8',
                                    }}
                                >
                                    <Typography className={active ? 'text-blue-600 font-medium' : 'text-gray-600'} style={{fontSize: 12, lineHeight: 16}}>
                                        {opt.label}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>
                    <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                        双列：宽屏下每行显示两个卡片；单列：每行一个卡片并占满整行。
                    </Typography>
                </View>
            </View>
            )}

            {/* 客户端 */}
            {activeTab === 'clients' && (
            <View>
                <View style={{padding: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8}}>
                    <SectionTitle icon={<Server size={16} color="#2563eb" />} title="客户端" subtitle={`共 ${agents.length} 个已接入客户端`} />
                    <AppButton size="xs" variant="soft" isDisabled={generating} onPress={openAddForm}>
                        <Plus size={13} color="#2563eb" />
                        <Typography className="text-blue-600" style={{fontSize: 11}}> {generating ? '生成中...' : '添加客户端'}</Typography>
                    </AppButton>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <View className="flex flex-row items-center justify-between flex-wrap gap-2">
                        <View style={{flex: 1, minWidth: 180}}>
                            <Typography className="text-gray-700" style={{fontSize: 13, lineHeight: 18}}>注册有效期</Typography>
                            <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                                超过该时间未上报数据，客户端将被标记为未注册；默认 20 分钟
                            </Typography>
                        </View>
                        <View className="flex flex-row items-center" style={{gap: 6}}>
                            <TextInput
                                value={validityMinutes}
                                onChangeText={setValidityMinutes}
                                keyboardType="numeric"
                                style={{
                                    width: 64, height: 30, borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 7,
                                    paddingHorizontal: 8, fontSize: 12, color: '#1f2937',
                                    backgroundColor: '#ffffff', textAlign: 'center',
                                }}
                            />
                            <Typography className="text-gray-500" style={{fontSize: 12, lineHeight: 16}}>分钟</Typography>
                            <AppButton size="xs" variant="soft" isDisabled={savingValidity} onPress={saveValidity}>
                                {savingValidity ? '保存中' : '保存'}
                            </AppButton>
                        </View>
                    </View>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 10}}>
                    <Typography className="text-gray-600" style={{fontSize: 12, lineHeight: 16}}>客户端列表</Typography>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator
                        style={{width: '100%'}}
                        onLayout={e => setClientTableWidth(Math.max(e.nativeEvent.layout.width, CLIENT_TABLE_W))}
                    >
                        <View style={{
                            width: clientTableWidth,
                            borderWidth: 1,
                            borderColor: '#eef1f5',
                            borderRadius: 10,
                            overflow: 'hidden',
                        }}>
                            <View style={{
                                flexDirection: 'row', height: 38, alignItems: 'center',
                                backgroundColor: '#f8fafc',
                                borderBottomWidth: 1, borderBottomColor: '#eef1f5',
                            }}>
                                {CLIENT_COLUMNS.map(c => (
                                    <ClientHeaderCell key={c.key} width={c.width} grow={c.grow}>{c.label}</ClientHeaderCell>
                                ))}
                            </View>
                            {agents.length === 0 ? (
                                <View style={{paddingVertical: 28, alignItems: 'center'}}>
                                    <Typography className="text-gray-400" style={{fontSize: 12, lineHeight: 16}}>
                                        暂无客户端，点击「添加客户端」接入
                                    </Typography>
                                </View>
                            ) : agents.map((agent, i) => {
                                const active = selectedAgentId === agent.id;
                                const fingerprint = agent.fingerprint || '';
                                return (
                                    <View
                                        key={agent.id}
                                        style={{
                                            flexDirection: 'row', alignItems: 'center', minHeight: 52,
                                            borderBottomWidth: i === agents.length - 1 ? 0 : 1,
                                            borderBottomColor: '#f1f5f9',
                                            backgroundColor: active ? '#f8fbff' : 'transparent',
                                        }}
                                    >
                                        <ClientCell width={180} grow={1}>
                                            <Pressable onPress={() => selectAgent(agent.id!)} style={{gap: 2}}>
                                                <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                                                    <View style={{width: 7, height: 7, borderRadius: 4, backgroundColor: active ? '#3b82f6' : '#cbd5e1'}} />
                                                    <Typography className="font-medium text-gray-800" numberOfLines={1} style={{fontSize: 12, lineHeight: 17}}>
                                                        {agent.name}
                                                    </Typography>
                                                </View>
                                                <Typography className="text-gray-400" numberOfLines={1} style={{fontSize: 10, lineHeight: 14}}>
                                                    {agent.ip}:{agent.port}
                                                </Typography>
                                            </Pressable>
                                        </ClientCell>
                                        <ClientCell width={250} grow={1.5}>
                                            <View style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
                                                <Typography className="text-gray-500" numberOfLines={1} style={{fontSize: 10, lineHeight: 14, fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, flex: 1}}>
                                                    {agent.token || '-'}
                                                </Typography>
                                                {agent.token ? (
                                                    <TableAction title="复制令牌" color="#64748b" onPress={() => copyText(agent.token!, '令牌')}>
                                                        <Copy size={13} color="#94a3b8" />
                                                    </TableAction>
                                                ) : null}
                                            </View>
                                        </ClientCell>
                                        <ClientCell width={210} grow={1.5}>
                                            <Typography className="text-gray-500" numberOfLines={1} style={{fontSize: 10, lineHeight: 14, fontFamily: Platform.OS === 'web' ? 'monospace' : undefined}}>
                                                {fingerprint ? `${fingerprint.slice(0, 20)}${fingerprint.length > 20 ? '…' : ''}` : '未登记'}
                                            </Typography>
                                        </ClientCell>
                                        <ClientCell width={100}>
                                            <StatusBadge active={!!agent.registered} label={agent.registered ? '已注册' : '未注册'} />
                                        </ClientCell>
                                        <ClientCell width={100}>
                                            <StatusBadge active={!agent.disabled} label={agent.disabled ? '已禁用' : '已启用'} activeColor="#2563eb" />
                                        </ClientCell>
                                        <ClientCell width={90}>
                                            {(() => {
                                                const status = agent.dockerStatus ?? 'unknown';
                                                const label = status === 'connected' ? '已连接'
                                                    : status === 'disconnected' ? '未连接'
                                                        : status === 'disabled' ? '未启用'
                                                            : status === 'uninstalled' ? '未安装' : '未上报';
                                                return (
                                                    <StatusBadge
                                                        active={status === 'connected' || status === 'disconnected'}
                                                        activeColor={status === 'connected' ? '#16a34a' : '#f59e0b'}
                                                        label={label}
                                                    />
                                                );
                                            })()}
                                        </ClientCell>
                                        <ClientCell width={80}>
                                            <RowMenuButton onOpen={rect => setActionMenu({agent, ...rect})} />
                                        </ClientCell>
                                    </View>
                                );
                            })}
                        </View>
                    </ScrollView>
                </View>

            </View>
            )}

            {/* 当前账号 */}
            {activeTab === 'account' && (
            <View>
                <View style={{padding: 16, paddingBottom: 12}}>
                    <SectionTitle icon={<User size={16} color="#2563eb" />} title="账号" subtitle="管理员登录与密码" />
                </View>
                <SettingsDivider />
                <View style={{padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10}}>
                    <View>
                        <Typography className="font-medium text-gray-800" style={{fontSize: 13, lineHeight: 18}}>
                            {user?.username || '-'}
                        </Typography>
                        <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                            {user?.email || '已登录'}
                        </Typography>
                    </View>
                    <AppButton variant="danger-soft" size="xs" onPress={logout}>退出登录</AppButton>
                </View>
                <SettingsDivider />
                <View style={{padding: 16, gap: 10, maxWidth: 420}}>
                    <Typography className="text-gray-700" style={{fontSize: 13, lineHeight: 18}}>修改密码</Typography>
                    <Field label="原密码" value={pwdForm.old} onChange={v => setPwdForm(f => ({...f, old: v}))} secure />
                    <Field label="新密码（至少 6 位）" value={pwdForm.next} onChange={v => setPwdForm(f => ({...f, next: v}))} secure />
                    <Field label="确认新密码" value={pwdForm.confirm} onChange={v => setPwdForm(f => ({...f, confirm: v}))} secure />
                    <View style={{flexDirection: 'row', justifyContent: 'flex-end'}}>
                        <AppButton size="sm" variant="soft" isDisabled={changingPwd} onPress={submitPassword}>
                            {changingPwd ? '保存中' : '保存密码'}
                        </AppButton>
                    </View>
                </View>
            </View>
            )}
                    </ScrollView>
                </View>
            </Card>

            {/* 客户端三点操作菜单 */}
            <ActionMenu
                rect={actionMenu}
                windowWidth={windowWidth}
                windowHeight={windowHeight}
                onClose={() => setActionMenu(null)}
                items={actionMenu ? [
                    {
                        label: '编辑',
                        icon: <Pencil size={14} color="#475569" />,
                        color: '#334155',
                        onPress: () => openEditForm(actionMenu.agent),
                    },
                    {
                        label: actionMenu.agent.disabled ? '启用' : '禁用',
                        icon: actionMenu.agent.disabled
                            ? <Power size={14} color="#16a34a" />
                            : <PowerOff size={14} color="#64748b" />,
                        color: actionMenu.agent.disabled ? '#16a34a' : '#334155',
                        onPress: () => handleToggleDisabled(actionMenu.agent),
                    },
                    {
                        label: '清除指纹并踢出',
                        icon: <Fingerprint size={14} color="#d97706" />,
                        color: '#334155',
                        onPress: () => handleClearFingerprint(actionMenu.agent),
                    },
                    {
                        label: '踢出',
                        icon: <LogOut size={14} color="#64748b" />,
                        color: '#334155',
                        onPress: () => handleKick(actionMenu.agent),
                    },
                    {
                        label: '删除',
                        icon: <Trash2 size={14} color="#dc2626" />,
                        color: '#dc2626',
                        dividerBefore: true,
                        onPress: () => handleDelete(actionMenu.agent),
                    },
                ] : []}
            />

            {/* 二次确认弹窗 */}
            <ConfirmDialog
                state={confirmState}
                busy={confirming}
                onCancel={() => {
                    if (!confirming) setConfirmState(null);
                }}
                onConfirm={runConfirm}
            />

            {/* 客户端编辑/添加弹窗（移动端友好） */}
            <Modal visible={showForm} transparent animationType="fade" onRequestClose={closeForm}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 20}}>
                    <View style={{width: '100%', maxWidth: 520, maxHeight: '88%', backgroundColor: '#ffffff', borderRadius: 12, padding: 16, gap: 10}}>
                        <View className="flex flex-row items-center justify-between">
                            <Typography className="font-semibold text-gray-800" style={{fontSize: 14, lineHeight: 20}}>
                                {editingId ? '编辑客户端' : '添加客户端'}
                            </Typography>
                            <Pressable onPress={closeForm} style={{padding: 4}}>
                                <X size={16} color="#64748b" />
                            </Pressable>
                        </View>
                        <Separator variant="thin" />
                        <ScrollView contentContainerStyle={{gap: 10, paddingBottom: 2}} showsVerticalScrollIndicator={false}>
                            <Field label="名称" value={form.name} onChange={(v) => setForm(f => ({...f, name: v}))} placeholder="如: 生产服务器" />
                            <Field label="IP 地址" value={form.ip} onChange={(v) => setForm(f => ({...f, ip: v}))} placeholder="如: 192.168.1.10" />
                            <Field label="端口" value={form.port} onChange={(v) => setForm(f => ({...f, port: v}))} placeholder="16700" keyboardType="numeric" />
                            <View style={{borderTopWidth: 1, borderTopColor: '#eef2f7', paddingTop: 10, gap: 10}}>
                                <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 16}}>
                                    WebDAV 凭据（与 agent config.yaml 中 webDAV 配置一致）
                                </Typography>
                                <Field label="WebDAV 用户名" value={form.webdavUsername} onChange={(v) => setForm(f => ({...f, webdavUsername: v}))} placeholder="如: agent" />
                                <Field
                                    label="WebDAV 密码"
                                    value={form.webdavPassword}
                                    onChange={(v) => setForm(f => ({...f, webdavPassword: v}))}
                                    placeholder={editingId ? '留空则不修改' : 'agent config.yaml 中的密码'}
                                    secure
                                />
                            </View>
                            <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                                Docker 监控在 agent 的 config.yaml 中配置（docker.enabled / endpoint），启用状态由 agent 上报，manager 不单独配置。
                            </Typography>

                            {!editingId && draft && (
                                <View style={{gap: 8, borderTopWidth: 1, borderTopColor: '#eef2f7', paddingTop: 10}}>
                                    <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 16}}>
                                        请将以下凭据配置到 agent 的 config.yaml，确认后再点击「添加」：
                                    </Typography>

                                    <View style={{gap: 4}}>
                                        <View className="flex flex-row items-center justify-between">
                                            <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 15}}>令牌 token</Typography>
                                            <Pressable onPress={() => copyText(draft.token, '令牌')} hitSlop={6}>
                                                <Typography className="text-blue-600" style={{fontSize: 11, lineHeight: 15}}>复制</Typography>
                                            </Pressable>
                                        </View>
                                        <TextInput
                                            editable={false}
                                            value={draft.token}
                                            style={{borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, color: '#1f2937', backgroundColor: '#f8fafc'}}
                                        />
                                    </View>

                                    <View style={{gap: 4}}>
                                        <View className="flex flex-row items-center justify-between">
                                            <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 15}}>RSA 公钥 publicKey</Typography>
                                            <Pressable onPress={() => copyText(draft.publicKey, '公钥')} hitSlop={6}>
                                                <Typography className="text-blue-600" style={{fontSize: 11, lineHeight: 15}}>复制</Typography>
                                            </Pressable>
                                        </View>
                                        <TextInput
                                            editable={false}
                                            multiline
                                            value={draft.publicKey}
                                            style={{
                                                borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
                                                fontSize: 10, lineHeight: 14, color: '#334155', backgroundColor: '#f8fafc', minHeight: 110, textAlignVertical: 'top',
                                                fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
                                            }}
                                        />
                                    </View>

                                    <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                                        取消不会保存任何凭据；凭据生成后 10 分钟内有效。
                                    </Typography>
                                </View>
                            )}

                            <View className="flex flex-row justify-end gap-2" style={{marginTop: 4}}>
                                <Pressable onPress={closeForm} style={{height: 30, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f5f8'}}>
                                    <Typography className="text-gray-500" style={{fontSize: 12}}>取消</Typography>
                                </Pressable>
                                <Pressable onPress={submit} style={{height: 30, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e0ebff'}}>
                                    <Typography className="font-medium text-blue-600" style={{fontSize: 12}}>{editingId ? '保存' : '添加'}</Typography>
                                </Pressable>
                            </View>
                        </ScrollView>
                    </View>
                </View>
            </Modal>
        </View>
    );
}

function Field({label, value, onChange, placeholder, keyboardType, secure}: {label: string; value: string; onChange: (v: string) => void; placeholder?: string; keyboardType?: 'default' | 'numeric'; secure?: boolean}) {
    return (
        <View style={{gap: 4}}>
            <Typography className="text-gray-500" style={{fontSize: 11, lineHeight: 15}}>{label}</Typography>
            <TextInput
                style={{borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#1f2937', backgroundColor: '#ffffff'}}
                value={value}
                onChangeText={onChange}
                placeholder={placeholder}
                placeholderTextColor="#9ca3af"
                keyboardType={keyboardType ?? 'default'}
                secureTextEntry={secure}
            />
        </View>
    );
}
