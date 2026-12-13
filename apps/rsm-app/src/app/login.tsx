import React, {useState} from "react";
import type {JSX} from "react";
import {ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View} from "react-native";
import {Typography} from "heroui-native";
import {useRouter} from "expo-router";
import {Lock, Server, Settings2, User} from "lucide-react-native";
import {normalizeBaseUrl} from "@rsm/shared-all";
import {useAuth} from "@/hooks/useAuth";
import {useSettings} from "@/hooks/useSettings";
import {useAppTheme} from "@/theme/useAppTheme";

interface FieldProps {
    icon: React.ReactNode;
    placeholder: string;
    value: string;
    onChange: (v: string) => void;
    secure?: boolean;
    autoFocus?: boolean;
}

function Field({icon, placeholder, value, onChange, secure, autoFocus}: FieldProps) {
    const {colors, isDark} = useAppTheme();
    const themedIcon = React.isValidElement<{color?: string}>(icon)
        ? React.cloneElement(icon, {color: icon.props.color ?? colors.textFaint})
        : icon;
    return (
        <View style={{
            flexDirection: 'row', alignItems: 'center', gap: 8,
            borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10,
            paddingHorizontal: 12, backgroundColor: colors.cardAlt,
        }}>
            {themedIcon}
            <TextInput
                style={{flex: 1, paddingVertical: 12, fontSize: 14, color: colors.text}}
                placeholder={placeholder}
                placeholderTextColor={colors.textFaint}
                keyboardAppearance={isDark ? 'dark' : 'light'}
                value={value}
                onChangeText={onChange}
                secureTextEntry={secure}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus={autoFocus}
                onSubmitEditing={() => {}}
            />
        </View>
    );
}

export default function Login(): JSX.Element {
    const {width} = useWindowDimensions();
    const router = useRouter();
    const {needsSetup, login, setup, serverBaseUrl, changeServer} = useAuth();
    const {t} = useSettings();
    const {colors, isDark} = useAppTheme();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [showServer, setShowServer] = useState(false);
    const [serverDraft, setServerDraft] = useState('');
    const [serverError, setServerError] = useState('');

    const setupMode = needsSetup;
    const compact = width < 480;
    const onPrimary = isDark ? '#0b1220' : '#ffffff';

    const openServerSetting = () => {
        setServerDraft(serverBaseUrl);
        setServerError('');
        setShowServer(true);
    };

    const saveServer = () => {
        const normalized = normalizeBaseUrl(serverDraft);
        if (!normalized) {
            setServerError(t('地址格式不正确，示例：http://192.168.10.23:16000'));
            return;
        }
        changeServer(normalized);
        setError('');
        setShowServer(false);
    };

    const submit = async () => {
        if (submitting) return;
        setError('');
        if (!username.trim() || !password) {
            setError(t('请输入用户名和密码'));
            return;
        }
        if (setupMode) {
            if (password.length < 6) {
                setError(t('密码长度不能少于 6 位'));
                return;
            }
            if (password !== confirm) {
                setError(t('两次输入的密码不一致'));
                return;
            }
        }
        setSubmitting(true);
        try {
            const res = setupMode
                ? await setup(username.trim(), password)
                : await login(username.trim(), password);
            if (!res.ok) {
                setError(res.msg ? t(res.msg) : t('操作失败，请稍后重试'));
                return;
            }
            router.replace('/(tabs)');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <KeyboardAvoidingView
            style={{flex: 1, backgroundColor: colors.background}}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <ScrollView contentContainerStyle={{flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20}}>
                <View style={{width: '100%', maxWidth: compact ? 420 : 460}}>
                    <View style={{alignItems: 'center', marginBottom: 24, gap: 10}}>
                        <View style={{
                            width: 56, height: 56, borderRadius: 16, backgroundColor: colors.primary,
                            alignItems: 'center', justifyContent: 'center',
                            shadowColor: colors.primary, shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: {width: 0, height: 6},
                        }}>
                            <Server size={28} color={onPrimary}/>
                        </View>
                        <Typography className="font-semibold" style={{fontSize: 22, lineHeight: 30, color: colors.text}}>
                            Remote Resource Manager
                        </Typography>
                        <Typography style={{fontSize: 13, lineHeight: 18, color: colors.textMuted}}>
                            {setupMode ? t('首次使用，请设置管理员账号') : t('请登录以查看服务器监控')}
                        </Typography>
                    </View>

                    <View style={{
                        backgroundColor: colors.card, borderRadius: 16, padding: 20, gap: 12,
                        borderWidth: 1, borderColor: colors.borderStrong,
                        shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 18, shadowOffset: {width: 0, height: 8},
                    }}>
                        {/* Manager 地址仅手机 App 需要配置；Web 由 manager 托管，天然同源 */}
                        {Platform.OS !== 'web' && (
                            <Pressable
                                onPress={openServerSetting}
                                style={({pressed}) => ({
                                    flexDirection: 'row', alignItems: 'center', gap: 8,
                                    paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10,
                                    borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: pressed ? colors.active : colors.elevated,
                                    opacity: pressed ? 0.75 : 1,
                                })}
                            >
                                <Server size={14} color={colors.textMuted}/>
                                <View style={{flex: 1, minWidth: 0}}>
                                    <Typography style={{fontSize: 10, lineHeight: 14, color: colors.textFaint}}>
                                        {t('Manager 地址')}
                                    </Typography>
                                    <Typography numberOfLines={1} style={{fontSize: 12, lineHeight: 16, color: colors.textSecondary}}>
                                        {serverBaseUrl}
                                    </Typography>
                                </View>
                                <Settings2 size={14} color={colors.textFaint}/>
                            </Pressable>
                        )}
                        <Field
                            icon={<User size={16} />}
                            placeholder={t('用户名')}
                            value={username}
                            onChange={setUsername}
                            autoFocus
                        />
                        <Field
                            icon={<Lock size={16} />}
                            placeholder={setupMode ? t('设置密码（至少 6 位）') : t('密码')}
                            value={password}
                            onChange={setPassword}
                            secure
                        />
                        {setupMode && (
                            <Field
                                icon={<Lock size={16} />}
                                placeholder={t('确认密码')}
                                value={confirm}
                                onChange={setConfirm}
                                secure
                            />
                        )}

                        {!!error && (
                            <Typography style={{fontSize: 12, lineHeight: 17, color: colors.danger}}>{error}</Typography>
                        )}

                        <Pressable
                            onPress={submit}
                            disabled={submitting}
                            style={({pressed}) => ({
                                marginTop: 4,
                                backgroundColor: colors.primary,
                                borderRadius: 10,
                                paddingVertical: 12,
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexDirection: 'row',
                                gap: 8,
                                opacity: submitting ? 0.7 : pressed ? 0.85 : 1,
                            })}
                        >
                            {submitting && <ActivityIndicator size="small" color={onPrimary}/>}
                            <Typography className="font-medium" style={{fontSize: 14, lineHeight: 20, color: onPrimary}}>
                                {submitting ? t('请稍候...') : setupMode ? t('创建管理员并进入') : t('登录')}
                            </Typography>
                        </Pressable>

                        <Typography style={{fontSize: 10, lineHeight: 15, textAlign: 'center', color: colors.textFaint}}>
                            {setupMode
                                ? t('该账号仅在本机首次启动时创建一次')
                                : t('登录状态将保持在当前设备')}
                        </Typography>
                    </View>
                </View>
            </ScrollView>

            {/* Manager 地址设置（仅手机 App） */}
            {Platform.OS !== 'web' && (
                <Modal visible={showServer} transparent animationType="fade" onRequestClose={() => setShowServer(false)}>
                    <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop, padding: 20}}>
                        <View style={{width: '100%', maxWidth: 420, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 14, padding: 18, gap: 10}}>
                            <Typography className="font-semibold" style={{fontSize: 15, lineHeight: 21, color: colors.text}}>
                                {t('设置 Manager 地址')}
                            </Typography>
                            <TextInput
                                value={serverDraft}
                                onChangeText={v => {
                                    setServerDraft(v);
                                    setServerError('');
                                }}
                                placeholder="http://192.168.10.23:16000"
                                placeholderTextColor={colors.textFaint}
                                keyboardAppearance={isDark ? 'dark' : 'light'}
                                autoCapitalize="none"
                                autoCorrect={false}
                                keyboardType="url"
                                style={{
                                    borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10,
                                    paddingHorizontal: 12, paddingVertical: 10, fontSize: 13,
                                    color: colors.text, backgroundColor: colors.cardAlt,
                                }}
                            />
                            <Typography style={{fontSize: 10, lineHeight: 15, color: colors.textFaint}}>
                                {t('支持 IP 或域名，可带端口；不填写协议时默认使用 http。')}
                            </Typography>
                            {!!serverError && (
                                <Typography style={{fontSize: 11, lineHeight: 16, color: colors.danger}}>{serverError}</Typography>
                            )}
                            <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4}}>
                                <Pressable
                                    onPress={() => setShowServer(false)}
                                    style={{height: 32, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.elevated}}
                                >
                                    <Typography style={{fontSize: 12, color: colors.textSecondary}}>{t('取消')}</Typography>
                                </Pressable>
                                <Pressable
                                    onPress={saveServer}
                                    style={{height: 32, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary}}
                                >
                                    <Typography className="font-medium" style={{fontSize: 12, color: onPrimary}}>{t('保存')}</Typography>
                                </Pressable>
                            </View>
                        </View>
                    </View>
                </Modal>
            )}
        </KeyboardAvoidingView>
    );
}
