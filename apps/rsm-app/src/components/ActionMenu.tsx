import React, {useState} from "react";
import {Modal, Pressable, View} from "react-native";
import {Typography} from "heroui-native";
import {Ellipsis} from "lucide-react-native";

/** 触发按钮在窗口中的位置，用于锚定弹出菜单 */
export interface ActionMenuRect {
    x: number; y: number; width: number; height: number;
}

export interface ActionMenuItemDef {
    label: string;
    icon: React.ReactNode;
    color: string;
    dividerBefore?: boolean;
    /** 不可点击（置灰） */
    disabled?: boolean;
    onPress: () => void;
}

function ActionMenuItem({label, icon, color, dividerBefore, disabled, onPress}: {
    label: string; icon: React.ReactNode; color: string; dividerBefore?: boolean; disabled?: boolean; onPress: () => void;
}) {
    const [hovered, setHovered] = useState(false);
    return (
        <>
            {dividerBefore ? <View style={{height: 1, backgroundColor: '#f1f5f9', marginVertical: 2}} /> : null}
            <Pressable
                onPress={disabled ? undefined : onPress}
                disabled={disabled}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                style={{
                    height: 34, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12,
                    backgroundColor: hovered && !disabled ? '#f8fafc' : 'transparent',
                    opacity: disabled ? 0.4 : 1,
                }}
            >
                {icon}
                <Typography className="font-medium" style={{fontSize: 12, lineHeight: 16, color}}>{label}</Typography>
            </Pressable>
        </>
    );
}

/** 三点操作菜单：按按钮位置弹出，自动避让窗口边缘 */
export function ActionMenu({rect, items, windowWidth, windowHeight, onClose}: {
    rect: ActionMenuRect | null;
    items: ActionMenuItemDef[];
    windowWidth: number;
    windowHeight: number;
    onClose: () => void;
}) {
    if (!rect) return null;
    const MENU_W = 176;
    const ITEM_H = 34;
    const dividerCount = items.filter(i => i.dividerBefore).length;
    const menuH = items.length * ITEM_H + 8 + dividerCount * 5;
    let top = rect.y + rect.height + 6;
    if (top + menuH > windowHeight - 8) top = Math.max(8, rect.y - menuH - 6);
    let left = rect.x + rect.width - MENU_W;
    left = Math.min(Math.max(8, left), Math.max(8, windowWidth - MENU_W - 8));
    return (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
            <Pressable style={{flex: 1}} onPress={onClose}>
                <View style={{
                    position: 'absolute', top, left, width: MENU_W,
                    backgroundColor: '#ffffff', borderRadius: 10, borderWidth: 1, borderColor: '#e5eaf1',
                    paddingVertical: 4, overflow: 'hidden',
                    shadowColor: '#0f172a', shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: {width: 0, height: 5}, elevation: 8,
                }}>
                    {items.map(item => (
                        <ActionMenuItem
                            key={item.label}
                            {...item}
                            onPress={() => {
                                onClose();
                                item.onPress();
                            }}
                        />
                    ))}
                </View>
            </Pressable>
        </Modal>
    );
}

/** 表格行内的「…」按钮：点击后上报自身位置 */
export function RowMenuButton({onOpen, tooltip = '操作'}: {
    onOpen: (rect: ActionMenuRect) => void;
    tooltip?: string;
}) {
    const [hovered, setHovered] = useState(false);
    const ref = React.useRef<View>(null);
    return (
        <View style={{position: 'relative', zIndex: hovered ? 20 : 0}}>
            <Pressable
                ref={ref}
                onPress={() => ref.current?.measureInWindow((x, y, width, height) => onOpen({x, y, width, height}))}
                hitSlop={4}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                style={{
                    width: 30, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: hovered ? '#eef2f7' : 'transparent',
                }}
            >
                <Ellipsis size={16} color="#64748b" />
            </Pressable>
            {hovered && (
                <View pointerEvents="none" style={{
                    position: 'absolute', right: 0, top: -28,
                    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6,
                    backgroundColor: 'rgba(15,23,42,0.92)', zIndex: 30,
                }}>
                    <Typography style={{color: '#ffffff', fontSize: 10, lineHeight: 14}}>{tooltip}</Typography>
                </View>
            )}
        </View>
    );
}
