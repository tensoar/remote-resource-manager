import React, {useEffect, useState} from "react";
import type {JSX} from "react";
import {Alert, ScrollView, TextInput, View} from "react-native";
import {Card, Separator, Typography, Switch} from "heroui-native";
import AppButton from "@/components/AppButton";
import {useAgent} from "@/hooks/useAgent";
import {RestHub} from "@/rest";
import {MessageHub} from "@/util";
import {IAgent} from "@rsm/shared-all";

interface AgentForm {
    name: string;
    ip: string;
    port: string;
    publicKey: string;
    dockerEnabled: boolean;
    dockerEndpoint: string;
}

const emptyForm: AgentForm = {name: '', ip: '', port: '16700', publicKey: '', dockerEnabled: false, dockerEndpoint: '/var/run/docker.sock'};

export default function Setting(): JSX.Element {
    const {agents, refresh, selectedAgentId, selectAgent} = useAgent();
    const [form, setForm] = useState<AgentForm>(emptyForm);
    const [editingId, setEditingId] = useState<number | null>(null);

    const resetForm = () => {
        setForm(emptyForm);
        setEditingId(null);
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
        const payload: Partial<IAgent> & {id?: number} = {
            name: form.name.trim(),
            ip: form.ip.trim(),
            port,
            publicKey: form.publicKey.trim(),
            dockerEnabled: form.dockerEnabled,
            dockerEndpoint: form.dockerEndpoint.trim() || '/var/run/docker.sock',
        };
        const res = editingId
            ? await RestHub.updateAgent({...payload, id: editingId})
            : await RestHub.addAgent(payload);
        if (res.isOk()) {
            MessageHub.emitNotifier('info', editingId ? '已更新' : '已添加');
            resetForm();
            await refresh();
        } else {
            MessageHub.emitNotifier('error', res.msg);
        }
    };

    const startEdit = (agent: IAgent) => {
        setEditingId(agent.id!);
        setForm({
            name: agent.name,
            ip: agent.ip,
            port: String(agent.port),
            publicKey: agent.publicKey || '',
            dockerEnabled: agent.dockerEnabled ?? false,
            dockerEndpoint: agent.dockerEndpoint || '/var/run/docker.sock',
        });
    };

    const handleDelete = (agent: IAgent) => {
        Alert.alert('删除确认', `确定删除客户端 ${agent.name} 吗？`, [
            {text: '取消', style: 'cancel'},
            {text: '删除', style: 'destructive', onPress: async () => {
                const res = await RestHub.deleteAgent(agent.id!);
                if (res.isOk()) {
                    MessageHub.emitNotifier('info', '已删除');
                    await refresh();
                } else {
                    MessageHub.emitNotifier('error', res.msg);
                }
            }},
        ]);
    };

    return (
        <ScrollView className="flex-1 w-full web-scroll-overlay" contentContainerClassName="max-w-[1500] w-full mx-auto gap-3 p-3 pb-10" showsVerticalScrollIndicator={false}>
            <Card className="gap-2 p-3" style={{borderRadius: 12}}>
                <Typography className="text-base font-semibold">{editingId ? '编辑客户端' : '添加客户端'}</Typography>
                <Field label="名称" value={form.name} onChange={(v) => setForm(f => ({...f, name: v}))} placeholder="如: 生产服务器" />
                <Field label="IP 地址" value={form.ip} onChange={(v) => setForm(f => ({...f, ip: v}))} placeholder="如: 192.168.1.10" />
                <Field label="端口" value={form.port} onChange={(v) => setForm(f => ({...f, port: v}))} placeholder="16700" keyboardType="numeric" />
                <Field label="Agent Key（对应 agent 配置的 publicKey）" value={form.publicKey} onChange={(v) => setForm(f => ({...f, publicKey: v}))} placeholder="如: agent-001" />
                <View className="flex flex-row items-center justify-between">
                    <Typography className="text-sm text-gray-600">启用 Docker 监控</Typography>
                    <Switch isSelected={form.dockerEnabled} onSelectedChange={(v: boolean) => setForm(f => ({...f, dockerEnabled: v}))} />
                </View>
                {form.dockerEnabled && (
                    <Field label="Docker Socket 地址" value={form.dockerEndpoint} onChange={(v) => setForm(f => ({...f, dockerEndpoint: v}))} placeholder="/var/run/docker.sock" />
                )}
                <View className="flex flex-row gap-2 mt-1">
                    <AppButton className="flex-1" onPress={submit}>{editingId ? '保存' : '添加'}</AppButton>
                    {editingId && <AppButton className="flex-1" variant="outline" onPress={resetForm}>取消</AppButton>}
                </View>
            </Card>

            <Card className="gap-1 p-3" style={{borderRadius: 12}}>
                <Typography className="text-base font-semibold">已接入客户端 ({agents.length})</Typography>
                <Separator variant="thin" />
                {agents.length === 0 ? (
                    <Typography className="text-sm text-gray-400 py-4">暂无客户端</Typography>
                ) : (
                    agents.map(agent => (
                        <View key={agent.id} className="flex flex-row items-center justify-between py-2 border-b border-gray-100">
                            <View className="flex-1 min-w-0">
                                <Typography className="text-sm text-gray-800">{agent.name}</Typography>
                                <Typography className="text-xs text-gray-400">{agent.ip}:{agent.port}{agent.disabled ? ' · 已禁用' : ''}</Typography>
                            </View>
                            <View className="flex flex-row gap-1">
                                <AppButton size="sm" variant="ghost" onPress={() => selectAgent(agent.id!)}>
                                    <Typography className="text-xs">{selectedAgentId === agent.id ? '已选中' : '选中'}</Typography>
                                </AppButton>
                                <AppButton size="sm" variant="ghost" onPress={() => startEdit(agent)}>
                                    <Typography className="text-xs">编辑</Typography>
                                </AppButton>
                                <AppButton size="sm" variant="ghost" onPress={() => handleDelete(agent)}>
                                    <Typography className="text-xs text-red-500">删除</Typography>
                                </AppButton>
                            </View>
                        </View>
                    ))
                )}
            </Card>
        </ScrollView>
    );
}

function Field({label, value, onChange, placeholder, keyboardType}: {label: string; value: string; onChange: (v: string) => void; placeholder?: string; keyboardType?: 'default' | 'numeric'}) {
    return (
        <View className="gap-1">
            <Typography className="text-xs text-gray-500">{label}</Typography>
            <TextInput
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800"
                value={value}
                onChangeText={onChange}
                placeholder={placeholder}
                placeholderTextColor="#9ca3af"
                keyboardType={keyboardType ?? 'default'}
            />
        </View>
    );
}