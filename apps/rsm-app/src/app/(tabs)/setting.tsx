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
import type {DefaultAgentMode, OverviewColumns} from "@/hooks/useSettings";
import {WINDOW_OPTIONS} from "@/hooks/useMonitorHistory";
import {RestHub, IAgentCredentialDraft} from "@/rest";
import {MessageHub} from "@/util";
import {IAgent} from "@rsm/shared-all";
import {Copy, Fingerprint, LogOut, Pencil, Plus, Power, PowerOff, Server, Settings as SettingsIcon, Trash2, User, X, SlidersHorizontal, Palette, Sun, Moon, Monitor as MonitorIcon, type LucideIcon} from "lucide-react-native";
import {ActionMenu, RowMenuButton} from "@/components/ActionMenu";
import {ConfirmDialog, type ConfirmState} from "@/components/ConfirmDialog";
import {useAuth} from "@/hooks/useAuth";
import {useAppTheme} from "@/theme/useAppTheme";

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
    const {colors} = useAppTheme();
    return <View style={{height: 1, backgroundColor: colors.divider, marginHorizontal: 16}} />;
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
    const {colors} = useAppTheme();
    return (
        <View style={{...clientCellStyle(width, grow), paddingHorizontal: 10, justifyContent: 'center'}}>
            <Typography style={{fontSize: 11, lineHeight: 15, color: colors.textMuted}}>{children}</Typography>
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

function StatusBadge({active, label, activeColor}: {active: boolean; label: string; activeColor?: string}) {
    const {colors} = useAppTheme();
    const dotColor = activeColor ?? colors.success;
    return (
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 5}}>
            <View style={{width: 7, height: 7, borderRadius: 4, backgroundColor: active ? dotColor : colors.textFaint}} />
            <Typography style={{fontSize: 11, lineHeight: 15, color: colors.textSecondary}}>{label}</Typography>
        </View>
    );
}

function TableAction({title, onPress, children}: {
    title: string; onPress: () => void; children: React.ReactNode;
}) {
    const [hovered, setHovered] = useState(false);
    const {colors} = useAppTheme();
    return (
        <View style={{position: 'relative', zIndex: hovered ? 20 : 0}}>
            <Pressable
                onPress={onPress}
                hitSlop={4}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                style={{
                    width: 30, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: hovered ? colors.active : 'transparent',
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

function SectionTitle({icon, title, subtitle}: {icon: React.ReactNode; title: string; subtitle?: string}) {
    const {colors} = useAppTheme();
    return (
        <View className="flex flex-row items-center gap-2.5">
            <View style={{width: 30, height: 30, borderRadius: 9, backgroundColor: colors.primarySoftAlt, alignItems: 'center', justifyContent: 'center'}}>
                {icon}
            </View>
            <View>
                <Typography style={{fontWeight: '600', color: colors.text, fontSize: 14, lineHeight: 20}}>{title}</Typography>
                {subtitle ? <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>{subtitle}</Typography> : null}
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
    const {colors} = useAppTheme();

    return (
        <View style={{gap: 6}}>
            <View
                onLayout={e => {
                    widthRef.current = e.nativeEvent.layout.width;
                }}
                {...pan.panHandlers}
                style={{height: 30, justifyContent: 'center'}}
            >
                <View style={{height: 5, borderRadius: 3, backgroundColor: colors.borderStrong}} />
                <View style={{position: 'absolute', left: 0, width: `${pct}%`, height: 5, borderRadius: 3, backgroundColor: colors.primary}} />
                <View
                    style={{
                        position: 'absolute', left: `${pct}%`, marginLeft: -8, width: 16, height: 16, borderRadius: 8,
                        backgroundColor: colors.card, borderWidth: 2, borderColor: colors.primary,
                        shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: {width: 0, height: 1},
                    }}
                />
            </View>
            <View className="flex flex-row justify-between">
                <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>{min}px</Typography>
                <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>{max}px</Typography>
            </View>
        </View>
    );
}

export default function Setting(): JSX.Element {
    const {agents, refresh, selectedAgentId, selectAgent} = useAgent();
    const {settings, setLayoutWidth, setDefaultWindowMs, setOverviewColumns, setLanguage, setTheme, setDefaultAgentMode, setDefaultAgentId, t} = useSettings();
    const {colors} = useAppTheme();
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
    /** 三点操作菜单：当前展开的客户端及按钮位置 */
    const [actionMenu, setActionMenu] = useState<{agent: IAgent; x: number; y: number; width: number; height: number} | null>(null);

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
            MessageHub.emitNotifier('error', t('有效期需在 1 - 1440 分钟之间'));
            return;
        }
        setSavingValidity(true);
        try {
            const res = await RestHub.updateSettings({agentValidityMinutes: minutes});
            if (res.isOk() && res.data) {
                setValidityMinutes(String(res.data.agentValidityMinutes));
                MessageHub.emitNotifier('info', t('已保存'));
            } else {
                MessageHub.emitNotifier('error', t(res.msg));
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
                MessageHub.emitNotifier('error', res.msg ? t(res.msg) : t('生成客户端凭据失败'));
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
                MessageHub.emitNotifier('info', t('{label}已复制', {label}));
                return;
            }
        } catch {
            // 忽略复制失败，提示手动复制
        }
        MessageHub.emitNotifier('info', t('当前环境不支持自动复制，请长按内容手动复制'));
    };

    const submit = async () => {
        if (!form.name.trim() || !form.ip.trim() || !form.port.trim()) {
            MessageHub.emitNotifier('error', t('请填写名称、IP 和端口'));
            return;
        }
        const port = parseInt(form.port, 10);
        if (isNaN(port) || port <= 0) {
            MessageHub.emitNotifier('error', t('端口无效'));
            return;
        }
        if (!editingId && !draft) {
            MessageHub.emitNotifier('error', t('客户端凭据已失效，请重新生成'));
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
            MessageHub.emitNotifier('info', editingId ? t('已更新') : t('已添加'));
            closeForm();
            await refresh();
        } else {
            MessageHub.emitNotifier('error', t(res.msg));
        }
    };

    const handleDelete = (agent: IAgent) => {
        setConfirmState({
            title: t('删除客户端'),
            message: t('确定删除客户端 {name} 吗？此操作不可恢复。', {name: agent.name}),
            confirmText: t('删除'),
            danger: true,
            onConfirm: async () => {
                const res = await RestHub.deleteAgent(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', t('已删除'));
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', t(res.msg));
                }
            },
        });
    };

    const handleClearFingerprint = (agent: IAgent) => {
        setConfirmState({
            title: t('清除指纹'),
            message: t('将清除 {name} 的指纹并同时踢出，下次注册会重新信任该客户端。', {name: agent.name}),
            confirmText: t('确认清除'),
            danger: true,
            onConfirm: async () => {
                const res = await RestHub.clearAgentFingerprint(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', t('指纹已清除并踢出'));
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', t(res.msg));
                }
            },
        });
    };

    const handleKick = (agent: IAgent) => {
        setConfirmState({
            title: t('踢出客户端'),
            message: t('确定将 {name} 踢出吗？客户端会自动重新注册。', {name: agent.name}),
            confirmText: t('踢出'),
            danger: true,
            onConfirm: async () => {
                const res = await RestHub.kickAgent(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', t('已踢出，等待客户端重新注册'));
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', t(res.msg));
                }
            },
        });
    };

    const handleToggleDisabled = (agent: IAgent) => {
        const nextDisabled = !agent.disabled;
        setConfirmState({
            title: nextDisabled ? t('禁用客户端') : t('启用客户端'),
            message: nextDisabled
                ? t('禁用后 {name} 将无法登录、注册和上报数据，确定禁用吗？', {name: agent.name})
                : t('确定重新启用 {name} 吗？', {name: agent.name}),
            confirmText: nextDisabled ? t('禁用') : t('启用'),
            danger: nextDisabled,
            onConfirm: async () => {
                const res = await RestHub.updateAgent({id: agent.id!, disabled: nextDisabled});
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', nextDisabled ? t('已禁用') : t('已启用'));
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', t(res.msg));
                }
            },
        });
    };

    const submitPassword = async () => {
        if (!pwdForm.old || !pwdForm.next) {
            MessageHub.emitNotifier('error', t('请填写原密码和新密码'));
            return;
        }
        if (pwdForm.next.length < 6) {
            MessageHub.emitNotifier('error', t('新密码长度不能少于 6 位'));
            return;
        }
        if (pwdForm.next !== pwdForm.confirm) {
            MessageHub.emitNotifier('error', t('两次输入的新密码不一致'));
            return;
        }
        setChangingPwd(true);
        try {
            const res = await RestHub.changePassword(pwdForm.old, pwdForm.next);
            if (res.isOk()) {
                MessageHub.emitNotifier('info', t('密码已修改'));
                setPwdForm({old: '', next: '', confirm: ''});
            } else {
                MessageHub.emitNotifier('error', t(res.msg));
            }
        } finally {
            setChangingPwd(false);
        }
    };

    const windowOptions = WINDOW_OPTIONS.filter(o => !o.custom);

    return (
        <View className={"flex-1 w-full pb-4"} style={{marginTop: (StatusBar.currentHeight || 10) - 10}}>
            <Card className="flex-1" style={{borderRadius: 16, padding: 0, overflow: 'hidden', backgroundColor: colors.card}}>
                <View style={{flexDirection: 'row', flex: 1}}>
                    {/* 侧边标签：与内容一起集成在大卡片中 */}
                    <View style={{
                        width: narrow ? 96 : 168,
                        backgroundColor: colors.cardAlt,
                        borderRightWidth: 1,
                        borderRightColor: colors.border,
                        paddingHorizontal: narrow ? 8 : 12,
                        paddingVertical: 14,
                        gap: 4,
                    }}>
                        <Typography style={{fontWeight: '600', color: colors.text, fontSize: narrow ? 16 : 18, lineHeight: 24, paddingHorizontal: 4, marginBottom: 6}}>
                            {t('设置')}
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
                                        backgroundColor: active ? colors.active : 'transparent',
                                    }}
                                >
                                    <Icon size={16} color={active ? colors.primary : colors.textFaint} />
                                    <Typography
                                        style={{fontWeight: active ? '500' : '400', color: active ? colors.text : colors.textMuted, fontSize: narrow ? 11 : 13, lineHeight: 16}}
                                    >
                                        {t(item.label)}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>

                    <ScrollView className="flex-1 web-scroll-overlay" contentContainerStyle={{paddingBottom: 24}} showsVerticalScrollIndicator={false}>
            {activeTab === 'general' && (
            <View>
                <View style={{padding: 16, paddingBottom: 12}}>
                    <SectionTitle icon={<SettingsIcon size={16} color={colors.primary} />} title={t('常规')} subtitle={t('界面与图表默认行为')} />
                </View>
                <SettingsDivider />

                {/* 外观与语言 */}
                <View style={{padding: 16, gap: 12}}>
                    <View className="flex flex-row items-center gap-2">
                        <Palette size={14} color={colors.textMuted} />
                        <Typography style={{color: colors.text, fontSize: 13, lineHeight: 18, fontWeight: '500'}}>{t('外观与语言')}</Typography>
                    </View>
                    <View style={{flexDirection: narrow ? 'column' : 'row', gap: 12}}>
                        <View style={{flex: 1, gap: 6}}>
                            <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 15}}>{t('界面语言')}</Typography>
                            <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                                {([{value: 'zh', label: '简体中文'}, {value: 'en', label: 'English'}] as const).map(opt => {
                                    const active = settings.language === opt.value;
                                    return (
                                        <Pressable
                                            key={opt.value}
                                            onPress={() => setLanguage(opt.value)}
                                            style={{
                                                paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8,
                                                backgroundColor: active ? colors.primarySoft : colors.elevated,
                                            }}
                                        >
                                            <Typography style={{fontSize: 12, lineHeight: 16, fontWeight: active ? '500' : '400', color: active ? colors.primary : colors.textSecondary}}>
                                                {opt.label}
                                            </Typography>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        </View>
                        <View style={{flex: 1, gap: 6}}>
                            <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 15}}>{t('主题模式')}</Typography>
                            <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                                {([
                                    {value: 'light', label: '浅色', icon: Sun},
                                    {value: 'dark', label: '深色', icon: Moon},
                                    {value: 'system', label: '跟随系统', icon: MonitorIcon},
                                ] as const).map(opt => {
                                    const active = settings.theme === opt.value;
                                    const Icon = opt.icon;
                                    return (
                                        <Pressable
                                            key={opt.value}
                                            onPress={() => setTheme(opt.value)}
                                            style={{
                                                flexDirection: 'row', alignItems: 'center', gap: 5,
                                                paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8,
                                                backgroundColor: active ? colors.primarySoft : colors.elevated,
                                            }}
                                        >
                                            <Icon size={13} color={active ? colors.primary : colors.textMuted} />
                                            <Typography style={{fontSize: 12, lineHeight: 16, fontWeight: active ? '500' : '400', color: active ? colors.primary : colors.textSecondary}}>
                                                {t(opt.label)}
                                            </Typography>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        </View>
                    </View>
                    <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                        {t('语言与主题保存在当前设备，深色主题在低亮度环境下更舒适。')}
                    </Typography>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <View className="flex flex-row items-center justify-between">
                        <View className="flex flex-row items-center gap-2">
                            <SlidersHorizontal size={14} color={colors.textMuted} />
                            <Typography style={{color: colors.textSecondary, fontSize: 13, lineHeight: 18}}>{t('主题布局宽度')}</Typography>
                        </View>
                        <Typography style={{fontWeight: '600', color: colors.primary, fontSize: 13, lineHeight: 18}}>{settings.layoutWidth}px</Typography>
                    </View>
                    <WidthSlider
                        value={settings.layoutWidth}
                        min={LAYOUT_WIDTH_MIN}
                        max={LAYOUT_WIDTH_MAX}
                        step={50}
                        onChange={setLayoutWidth}
                    />
                    <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                        {t('控制页面内容区域的最大宽度，窄屏下自动填满可用空间。')}
                    </Typography>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <Typography style={{color: colors.textSecondary, fontSize: 13, lineHeight: 18}}>{t('默认时间窗口')}</Typography>
                    <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                        {windowOptions.map(opt => {
                            const active = settings.defaultWindowMs === opt.ms;
                            return (
                                <Pressable
                                    key={opt.ms}
                                    onPress={() => setDefaultWindowMs(opt.ms)}
                                    style={{
                                        paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8,
                                        backgroundColor: active ? colors.primarySoft : colors.elevated,
                                    }}
                                >
                                    <Typography style={{fontWeight: active ? '500' : '400', color: active ? colors.primary : colors.textSecondary, fontSize: 12, lineHeight: 16}}>
                                        {t(opt.label)}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>
                    <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                        {t('进入概览页时默认选中的时间窗口。')}
                    </Typography>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <Typography style={{color: colors.textSecondary, fontSize: 13, lineHeight: 18}}>{t('概览显示样式')}</Typography>
                    <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                        {([{value: 'double', label: '双列'}, {value: 'single', label: '单列'}] as {value: OverviewColumns; label: string}[]).map(opt => {
                            const active = settings.overviewColumns === opt.value;
                            return (
                                <Pressable
                                    key={opt.value}
                                    onPress={() => setOverviewColumns(opt.value)}
                                    style={{
                                        paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8,
                                        backgroundColor: active ? colors.primarySoft : colors.elevated,
                                    }}
                                >
                                    <Typography style={{fontWeight: active ? '500' : '400', color: active ? colors.primary : colors.textSecondary, fontSize: 12, lineHeight: 16}}>
                                        {t(opt.label)}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>
                    <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                        {t('双列：宽屏下每行显示两个卡片；单列：每行一个卡片并占满整行。')}
                    </Typography>
                </View>
                <SettingsDivider />

                {/* 登录后默认选中的服务器 */}
                <View style={{padding: 16, gap: 12}}>
                    <Typography style={{color: colors.textSecondary, fontSize: 13, lineHeight: 18}}>{t('登录后默认服务器')}</Typography>
                    <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                        {([
                            {value: 'first', label: '列表第一个'},
                            {value: 'last', label: '上次选择'},
                            {value: 'fixed', label: '指定服务器'},
                        ] as {value: DefaultAgentMode; label: string}[]).map(opt => {
                            const active = settings.defaultAgentMode === opt.value;
                            return (
                                <Pressable
                                    key={opt.value}
                                    onPress={() => setDefaultAgentMode(opt.value)}
                                    style={{
                                        paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8,
                                        backgroundColor: active ? colors.primarySoft : colors.elevated,
                                    }}
                                >
                                    <Typography style={{fontWeight: active ? '500' : '400', color: active ? colors.primary : colors.textSecondary, fontSize: 12, lineHeight: 16}}>
                                        {t(opt.label)}
                                    </Typography>
                                </Pressable>
                            );
                        })}
                    </View>
                    {settings.defaultAgentMode === 'fixed' && (
                        agents.length === 0 ? (
                            <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                                {t('暂无客户端，请先在「客户端」中添加')}
                            </Typography>
                        ) : (
                            <View className="flex flex-row flex-wrap" style={{gap: 8}}>
                                {agents.map(agent => {
                                    const active = settings.defaultAgentId === agent.id;
                                    return (
                                        <Pressable
                                            key={agent.id}
                                            onPress={() => setDefaultAgentId(agent.id!)}
                                            style={{
                                                paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8,
                                                backgroundColor: active ? colors.primarySoft : colors.elevated,
                                            }}
                                        >
                                            <Typography style={{fontWeight: active ? '500' : '400', color: active ? colors.primary : colors.textSecondary, fontSize: 12, lineHeight: 16}}>
                                                {agent.name}
                                            </Typography>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        )
                    )}
                    {settings.defaultAgentMode === 'fixed'
                        && settings.defaultAgentId != null
                        && !agents.some(a => a.id === settings.defaultAgentId) && (
                        <Typography style={{color: colors.warning, fontSize: 10, lineHeight: 14}}>
                            {t('指定的服务器已不存在，登录后将回退到列表第一个。')}
                        </Typography>
                    )}
                    <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                        {t('登录后默认选中的服务器；刷新页面始终保持当前选择。')}
                    </Typography>
                </View>
            </View>
            )}

            {/* 客户端 */}
            {activeTab === 'clients' && (
            <View>
                <View style={{padding: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8}}>
                    <SectionTitle icon={<Server size={16} color={colors.primary} />} title={t('客户端')} subtitle={t('共 {count} 个已接入客户端', {count: agents.length})} />
                    <AppButton size="xs" variant="soft" isDisabled={generating} onPress={openAddForm}>
                        <Plus size={13} color={colors.primary} />
                        <Typography style={{color: colors.primary, fontSize: 11}}> {generating ? t('生成中...') : t('添加客户端')}</Typography>
                    </AppButton>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 12}}>
                    <View style={{flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', justifyContent: 'space-between', gap: 10}}>
                        <View style={{flex: narrow ? undefined : 1, minWidth: narrow ? 0 : 180}}>
                            <Typography style={{color: colors.textSecondary, fontSize: 13, lineHeight: 18}}>{t('注册有效期')}</Typography>
                            <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                                {t('超过该时间未上报数据，客户端将被标记为未注册；默认 20 分钟')}
                            </Typography>
                        </View>
                        <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: narrow ? 'flex-end' : 'flex-start', gap: 6, flexShrink: 0}}>
                            <TextInput
                                value={validityMinutes}
                                onChangeText={setValidityMinutes}
                                keyboardType="numeric"
                                // Android 默认带纵向内边距，固定高度时文字会被裁成需要内部滚动；
                                // 这里清零纵向 padding/字体额外留白并垂直居中
                                underlineColorAndroid="transparent"
                                textAlignVertical="center"
                                style={{
                                    width: 72, height: 34, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 7,
                                    paddingHorizontal: 8, paddingVertical: 0, marginVertical: 0,
                                    fontSize: 13, lineHeight: 18, color: colors.text,
                                    backgroundColor: colors.cardAlt, textAlign: 'center',
                                }}
                            />
                            <Typography style={{color: colors.textMuted, fontSize: 12, lineHeight: 16}}>{t('分钟')}</Typography>
                            <AppButton size="xs" variant="soft" isDisabled={savingValidity} onPress={saveValidity}>
                                {savingValidity ? t('保存中') : t('保存')}
                            </AppButton>
                        </View>
                    </View>
                </View>
                <SettingsDivider />

                <View style={{padding: 16, gap: 10}}>
                    <Typography style={{color: colors.textSecondary, fontSize: 12, lineHeight: 16}}>{t('客户端列表')}</Typography>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator
                        style={{width: '100%'}}
                        onLayout={e => setClientTableWidth(Math.max(e.nativeEvent.layout.width, CLIENT_TABLE_W))}
                    >
                        <View style={{
                            width: clientTableWidth,
                            borderWidth: 1,
                            borderColor: colors.border,
                            borderRadius: 10,
                            overflow: 'hidden',
                        }}>
                            <View style={{
                                flexDirection: 'row', height: 38, alignItems: 'center',
                                backgroundColor: colors.cardAlt,
                                borderBottomWidth: 1, borderBottomColor: colors.border,
                            }}>
                                {CLIENT_COLUMNS.map(c => (
                                    <ClientHeaderCell key={c.key} width={c.width} grow={c.grow}>{t(c.label)}</ClientHeaderCell>
                                ))}
                            </View>
                            {agents.length === 0 ? (
                                <View style={{paddingVertical: 28, alignItems: 'center'}}>
                                    <Typography style={{color: colors.textFaint, fontSize: 12, lineHeight: 16}}>
                                        {t('暂无客户端，点击「添加客户端」接入')}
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
                                            borderBottomColor: colors.divider,
                                            backgroundColor: active ? colors.primarySoftAlt : 'transparent',
                                        }}
                                    >
                                        <ClientCell width={180} grow={1}>
                                            <Pressable onPress={() => selectAgent(agent.id!)} style={{gap: 2}}>
                                                <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                                                    <View style={{width: 7, height: 7, borderRadius: 4, backgroundColor: active ? colors.primary : colors.textFaint}} />
                                                    <Typography numberOfLines={1} style={{fontWeight: '500', color: colors.text, fontSize: 12, lineHeight: 17}}>
                                                        {agent.name}
                                                    </Typography>
                                                </View>
                                                <Typography numberOfLines={1} style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                                                    {agent.ip}:{agent.port}
                                                </Typography>
                                            </Pressable>
                                        </ClientCell>
                                        <ClientCell width={250} grow={1.5}>
                                            <View style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
                                                <Typography numberOfLines={1} style={{color: colors.textMuted, fontSize: 10, lineHeight: 14, fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, flex: 1}}>
                                                    {agent.token || '-'}
                                                </Typography>
                                                {agent.token ? (
                                                    <TableAction title={t('复制令牌')} onPress={() => copyText(agent.token!, t('令牌'))}>
                                                        <Copy size={13} color={colors.textFaint} />
                                                    </TableAction>
                                                ) : null}
                                            </View>
                                        </ClientCell>
                                        <ClientCell width={210} grow={1.5}>
                                            <Typography numberOfLines={1} style={{color: colors.textMuted, fontSize: 10, lineHeight: 14, fontFamily: Platform.OS === 'web' ? 'monospace' : undefined}}>
                                                {fingerprint ? `${fingerprint.slice(0, 20)}${fingerprint.length > 20 ? '…' : ''}` : t('未登记')}
                                            </Typography>
                                        </ClientCell>
                                        <ClientCell width={100}>
                                            <StatusBadge active={!!agent.registered} label={agent.registered ? t('已注册') : t('未注册')} />
                                        </ClientCell>
                                        <ClientCell width={100}>
                                            <StatusBadge active={!agent.disabled} label={agent.disabled ? t('已禁用') : t('已启用')} activeColor={colors.primary} />
                                        </ClientCell>
                                        <ClientCell width={90}>
                                            {(() => {
                                                const status = agent.dockerStatus ?? 'unknown';
                                                const label = status === 'connected' ? t('已连接')
                                                    : status === 'disconnected' ? t('未连接')
                                                        : status === 'disabled' ? t('未启用')
                                                            : status === 'uninstalled' ? t('未安装') : t('未上报');
                                                return (
                                                    <StatusBadge
                                                        active={status === 'connected' || status === 'disconnected'}
                                                        activeColor={status === 'connected' ? colors.success : colors.warning}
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
                    <SectionTitle icon={<User size={16} color={colors.primary} />} title={t('账号')} subtitle={t('管理员登录与密码')} />
                </View>
                <SettingsDivider />
                <View style={{padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10}}>
                    <View>
                        <Typography style={{fontWeight: '500', color: colors.text, fontSize: 13, lineHeight: 18}}>
                            {user?.username || '-'}
                        </Typography>
                        <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                            {user?.email || t('已登录')}
                        </Typography>
                    </View>
                    <AppButton variant="danger-soft" size="xs" onPress={logout}>{t('退出登录')}</AppButton>
                </View>
                <SettingsDivider />
                <View style={{padding: 16, gap: 10, maxWidth: 420}}>
                    <Typography style={{color: colors.textSecondary, fontSize: 13, lineHeight: 18}}>{t('修改密码')}</Typography>
                    <Field label={t('原密码')} value={pwdForm.old} onChange={v => setPwdForm(f => ({...f, old: v}))} secure />
                    <Field label={t('新密码（至少 6 位）')} value={pwdForm.next} onChange={v => setPwdForm(f => ({...f, next: v}))} secure />
                    <Field label={t('确认新密码')} value={pwdForm.confirm} onChange={v => setPwdForm(f => ({...f, confirm: v}))} secure />
                    <View style={{flexDirection: 'row', justifyContent: 'flex-end'}}>
                        <AppButton size="sm" variant="soft" isDisabled={changingPwd} onPress={submitPassword}>
                            {changingPwd ? t('保存中') : t('保存密码')}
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
                        label: t('编辑'),
                        icon: <Pencil size={14} color={colors.textSecondary} />,
                        color: colors.text,
                        onPress: () => openEditForm(actionMenu.agent),
                    },
                    {
                        label: actionMenu.agent.disabled ? t('启用') : t('禁用'),
                        icon: actionMenu.agent.disabled
                            ? <Power size={14} color={colors.success} />
                            : <PowerOff size={14} color={colors.textMuted} />,
                        color: actionMenu.agent.disabled ? colors.success : colors.text,
                        onPress: () => handleToggleDisabled(actionMenu.agent),
                    },
                    {
                        label: t('清除指纹并踢出'),
                        icon: <Fingerprint size={14} color={colors.warning} />,
                        color: colors.text,
                        onPress: () => handleClearFingerprint(actionMenu.agent),
                    },
                    {
                        label: t('踢出'),
                        icon: <LogOut size={14} color={colors.textMuted} />,
                        color: colors.text,
                        onPress: () => handleKick(actionMenu.agent),
                    },
                    {
                        label: t('删除'),
                        icon: <Trash2 size={14} color={colors.danger} />,
                        color: colors.danger,
                        dividerBefore: true,
                        onPress: () => handleDelete(actionMenu.agent),
                    },
                ] : []}
            />

            {/* 二次确认弹窗 */}
            <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />

            {/* 客户端编辑/添加弹窗（移动端友好） */}
            <Modal visible={showForm} transparent animationType="fade" onRequestClose={closeForm}>
                <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop, padding: 20}}>
                    <View style={{width: '100%', maxWidth: 520, maxHeight: '88%', backgroundColor: colors.card, borderRadius: 12, padding: 16, gap: 10}}>
                        <View className="flex flex-row items-center justify-between">
                            <Typography style={{fontWeight: '600', color: colors.text, fontSize: 14, lineHeight: 20}}>
                                {editingId ? t('编辑客户端') : t('添加客户端')}
                            </Typography>
                            <Pressable onPress={closeForm} style={{padding: 4}}>
                                <X size={16} color={colors.textMuted} />
                            </Pressable>
                        </View>
                        <Separator variant="thin" />
                        <ScrollView contentContainerStyle={{gap: 10, paddingBottom: 2}} showsVerticalScrollIndicator={false}>
                            <Field label={t('名称')} value={form.name} onChange={(v) => setForm(f => ({...f, name: v}))} placeholder={t('如: 生产服务器')} />
                            <Field label={t('IP 地址')} value={form.ip} onChange={(v) => setForm(f => ({...f, ip: v}))} placeholder={t('如: 192.168.1.10')} />
                            <Field label={t('端口')} value={form.port} onChange={(v) => setForm(f => ({...f, port: v}))} placeholder="16700" keyboardType="numeric" />
                            <View style={{borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 10}}>
                                <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 16}}>
                                    {t('WebDAV 凭据（与 agent config.yaml 中 webDAV 配置一致）')}
                                </Typography>
                                <Field label={t('WebDAV 用户名')} value={form.webdavUsername} onChange={(v) => setForm(f => ({...f, webdavUsername: v}))} placeholder={t('如: agent')} />
                                <Field
                                    label={t('WebDAV 密码')}
                                    value={form.webdavPassword}
                                    onChange={(v) => setForm(f => ({...f, webdavPassword: v}))}
                                    placeholder={editingId ? t('留空则不修改') : t('agent config.yaml 中的密码')}
                                    secure
                                />
                            </View>
                            <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                                {t('Docker 监控在 agent 的 config.yaml 中配置（docker.enabled / endpoint），启用状态由 agent 上报，manager 不单独配置。')}
                            </Typography>

                            {!editingId && draft && (
                                <View style={{gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10}}>
                                    <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 16}}>
                                        {t('请将以下凭据配置到 agent 的 config.yaml，确认后再点击「添加」：')}
                                    </Typography>

                                    <View style={{gap: 4}}>
                                        <View className="flex flex-row items-center justify-between">
                                            <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 15}}>{t('令牌 token')}</Typography>
                                            <Pressable onPress={() => copyText(draft.token, t('令牌'))} hitSlop={6}>
                                                <Typography style={{color: colors.primary, fontSize: 11, lineHeight: 15}}>{t('复制')}</Typography>
                                            </Pressable>
                                        </View>
                                        <TextInput
                                            editable={false}
                                            value={draft.token}
                                            style={{borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, color: colors.text, backgroundColor: colors.cardAlt}}
                                        />
                                    </View>

                                    <View style={{gap: 4}}>
                                        <View className="flex flex-row items-center justify-between">
                                            <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 15}}>{t('RSA 公钥 publicKey')}</Typography>
                                            <Pressable onPress={() => copyText(draft.publicKey, t('公钥'))} hitSlop={6}>
                                                <Typography style={{color: colors.primary, fontSize: 11, lineHeight: 15}}>{t('复制')}</Typography>
                                            </Pressable>
                                        </View>
                                        <TextInput
                                            editable={false}
                                            multiline
                                            value={draft.publicKey}
                                            style={{
                                                borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
                                                fontSize: 10, lineHeight: 14, color: colors.textSecondary, backgroundColor: colors.cardAlt, minHeight: 110, textAlignVertical: 'top',
                                                fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
                                            }}
                                        />
                                    </View>

                                    <Typography style={{color: colors.textFaint, fontSize: 10, lineHeight: 14}}>
                                        {t('取消不会保存任何凭据；凭据生成后 10 分钟内有效。')}
                                    </Typography>
                                </View>
                            )}

                            <View className="flex flex-row justify-end gap-2" style={{marginTop: 4}}>
                                <Pressable onPress={closeForm} style={{height: 30, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.elevated}}>
                                    <Typography style={{color: colors.textMuted, fontSize: 12}}>{t('取消')}</Typography>
                                </Pressable>
                                <Pressable onPress={submit} style={{height: 30, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft}}>
                                    <Typography style={{fontWeight: '500', color: colors.primary, fontSize: 12}}>{editingId ? t('保存') : t('添加')}</Typography>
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
    const {colors} = useAppTheme();
    return (
        <View style={{gap: 4}}>
            <Typography style={{color: colors.textMuted, fontSize: 11, lineHeight: 15}}>{label}</Typography>
            <TextInput
                style={{borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: colors.text, backgroundColor: colors.card}}
                value={value}
                onChangeText={onChange}
                placeholder={placeholder}
                placeholderTextColor={colors.textFaint}
                keyboardType={keyboardType ?? 'default'}
                secureTextEntry={secure}
            />
        </View>
    );
}
