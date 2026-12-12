import React, {useState} from "react";
import type {JSX} from "react";
import {ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View} from "react-native";
import {Typography} from "heroui-native";
import {useRouter} from "expo-router";
import {Lock, Server, Settings2, User} from "lucide-react-native";
import {normalizeBaseUrl} from "@rsm/shared-all";
import {useAuth} from "@/hooks/useAuth";

interface FieldProps {
    icon: React.ReactNode;
    placeholder: string;
    value: string;
    onChange: (v: string) => void;
    secure?: boolean;
    autoFocus?: boolean;
}

function Field({icon, placeholder, value, onChange, secure, autoFocus}: FieldProps) {
    return (
        <View style={{
            flexDirection: 'row', alignItems: 'center', gap: 8,
            borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10,
            paddingHorizontal: 12, backgroundColor: '#f8fafc',
        }}>
            {icon}
            <TextInput
                style={{flex: 1, paddingVertical: 12, fontSize: 14, color: '#0f172a'}}
                placeholder={placeholder}
                placeholderTextColor="#94a3b8"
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

    const openServerSetting = () => {
        setServerDraft(serverBaseUrl);
        setServerError('');
        setShowServer(true);
    };

    const saveServer = () => {
        const normalized = normalizeBaseUrl(serverDraft);
        if (!normalized) {
            setServerError('地址格式不正确，示例：http://192.168.10.23:16000');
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
            setError('请输入用户名和密码');
            return;
        }
        if (setupMode) {
            if (password.length < 6) {
                setError('密码长度不能少于 6 位');
                return;
            }
            if (password !== confirm) {
                setError('两次输入的密码不一致');
                return;
            }
        }
        setSubmitting(true);
        try {
            const res = setupMode
                ? await setup(username.trim(), password)
                : await login(username.trim(), password);
            if (!res.ok) {
                setError(res.msg || '操作失败，请稍后重试');
                return;
            }
            router.replace('/(tabs)');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <KeyboardAvoidingView
            style={{flex: 1, backgroundColor: '#f1f5f9'}}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <ScrollView contentContainerStyle={{flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20}}>
                <View style={{width: '100%', maxWidth: compact ? 420 : 460}}>
                    <View style={{alignItems: 'center', marginBottom: 24, gap: 10}}>
                        <View style={{
                            width: 56, height: 56, borderRadius: 16, backgroundColor: '#2563eb',
                            alignItems: 'center', justifyContent: 'center',
                            shadowColor: '#2563eb', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: {width: 0, height: 6},
                        }}>
                            <Server size={28} color="#ffffff"/>
                        </View>
                        <Typography className="font-semibold text-gray-800" style={{fontSize: 22, lineHeight: 30}}>
                            Remote Resource Manager
                        </Typography>
                        <Typography className="text-gray-500" style={{fontSize: 13, lineHeight: 18}}>
                            {setupMode ? '首次使用，请设置管理员账号' : '请登录以查看服务器监控'}
                        </Typography>
                    </View>

                    <View style={{
                        backgroundColor: '#ffffff', borderRadius: 16, padding: 20, gap: 12,
                        borderWidth: 1, borderColor: '#e2e8f0',
                        shadowColor: '#0f172a', shadowOpacity: 0.06, shadowRadius: 18, shadowOffset: {width: 0, height: 8},
                    }}>
                        {/* Manager 地址仅手机 App 需要配置；Web 由 manager 托管，天然同源 */}
                        {Platform.OS !== 'web' && (
                            <Pressable
                                onPress={openServerSetting}
                                style={({pressed}) => ({
                                    flexDirection: 'row', alignItems: 'center', gap: 8,
                                    paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10,
                                    borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#f1f5f9',
                                    opacity: pressed ? 0.75 : 1,
                                })}
                            >
                                <Server size={14} color="#64748b"/>
                                <View style={{flex: 1, minWidth: 0}}>
                                    <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 14}}>
                                        Manager 地址
                                    </Typography>
                                    <Typography className="text-gray-700" numberOfLines={1} style={{fontSize: 12, lineHeight: 16}}>
                                        {serverBaseUrl}
                                    </Typography>
                                </View>
                                <Settings2 size={14} color="#94a3b8"/>
                            </Pressable>
                        )}
                        <Field
                            icon={<User size={16} color="#94a3b8"/>}
                            placeholder="用户名"
                            value={username}
                            onChange={setUsername}
                            autoFocus
                        />
                        <Field
                            icon={<Lock size={16} color="#94a3b8"/>}
                            placeholder={setupMode ? '设置密码（至少 6 位）' : '密码'}
                            value={password}
                            onChange={setPassword}
                            secure
                        />
                        {setupMode && (
                            <Field
                                icon={<Lock size={16} color="#94a3b8"/>}
                                placeholder="确认密码"
                                value={confirm}
                                onChange={setConfirm}
                                secure
                            />
                        )}

                        {!!error && (
                            <Typography style={{fontSize: 12, lineHeight: 17, color: '#dc2626'}}>{error}</Typography>
                        )}

                        <Pressable
                            onPress={submit}
                            disabled={submitting}
                            style={({pressed}) => ({
                                marginTop: 4,
                                backgroundColor: '#2563eb',
                                borderRadius: 10,
                                paddingVertical: 12,
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexDirection: 'row',
                                gap: 8,
                                opacity: submitting ? 0.7 : pressed ? 0.85 : 1,
                            })}
                        >
                            {submitting && <ActivityIndicator size="small" color="#ffffff"/>}
                            <Typography className="font-medium text-white" style={{fontSize: 14, lineHeight: 20}}>
                                {submitting ? '请稍候...' : setupMode ? '创建管理员并进入' : '登录'}
                            </Typography>
                        </Pressable>

                        <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 15, textAlign: 'center'}}>
                            {setupMode
                                ? '该账号仅在本机首次启动时创建一次'
                                : '登录状态将保持在当前设备'}
                        </Typography>
                    </View>
                </View>
            </ScrollView>

            {/* Manager 地址设置（仅手机 App） */}
            {Platform.OS !== 'web' && (
                <Modal visible={showServer} transparent animationType="fade" onRequestClose={() => setShowServer(false)}>
                    <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15,23,42,0.35)', padding: 20}}>
                        <View style={{width: '100%', maxWidth: 420, backgroundColor: '#ffffff', borderRadius: 14, padding: 18, gap: 10}}>
                            <Typography className="font-semibold text-gray-800" style={{fontSize: 15, lineHeight: 21}}>
                                设置 Manager 地址
                            </Typography>
                            <TextInput
                                value={serverDraft}
                                onChangeText={v => {
                                    setServerDraft(v);
                                    setServerError('');
                                }}
                                placeholder="http://192.168.10.23:16000"
                                placeholderTextColor="#94a3b8"
                                autoCapitalize="none"
                                autoCorrect={false}
                                keyboardType="url"
                                style={{
                                    borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10,
                                    paddingHorizontal: 12, paddingVertical: 10, fontSize: 13,
                                    color: '#0f172a', backgroundColor: '#f8fafc',
                                }}
                            />
                            <Typography className="text-gray-400" style={{fontSize: 10, lineHeight: 15}}>
                                支持 IP 或域名，可带端口；不填写协议时默认使用 http。
                            </Typography>
                            {!!serverError && (
                                <Typography style={{fontSize: 11, lineHeight: 16, color: '#dc2626'}}>{serverError}</Typography>
                            )}
                            <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4}}>
                                <Pressable
                                    onPress={() => setShowServer(false)}
                                    style={{height: 32, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f5f8'}}
                                >
                                    <Typography className="text-gray-500" style={{fontSize: 12}}>取消</Typography>
                                </Pressable>
                                <Pressable
                                    onPress={saveServer}
                                    style={{height: 32, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563eb'}}
                                >
                                    <Typography className="font-medium text-white" style={{fontSize: 12}}>保存</Typography>
                                </Pressable>
                            </View>
                        </View>
                    </View>
                </Modal>
            )}
        </KeyboardAvoidingView>
    );
}
