
export interface IAgent {
    id?: number;
    userId: number;
    name: string;
    ip: string;
    port: number;
    /** @deprecated 已由 token + RSA 认证替代，保留仅为兼容旧数据 */
    securityKeyHash?: string;
    /** RSA 公钥（PEM），由 manager 生成并下发到 agent */
    publicKey: string;
    /** agent 认证令牌（uuid v4），由 manager 生成 */
    token?: string;
    /** agent 机器指纹（sha256），首次注册后写入 */
    fingerprint?: string | null;
    /** 是否已完成注册（指纹校验通过） */
    registered?: boolean;
    /** agent WebDAV 用户名（manager 访问 agent WebDAV 时使用） */
    webdavUsername?: string;
    /** agent WebDAV 密码（仅写入时使用，接口不会返回） */
    webdavPassword?: string;
    disabled: boolean;
    createTime: number;
    /**
     * 最近一次上报的 Docker 监控状态（只读）。
     * Docker 的启用与连接配置在 agent 的 config.yaml 中，manager 不保存该配置，
     * 此字段由 manager 根据 agent 上报的快照动态附加。
     */
    dockerStatus?: 'unknown' | 'disabled' | 'uninstalled' | 'connected' | 'disconnected';
}

export interface IUser {
    id?: number;
    username: string;
    passwordHash: string;
    email: string;
    createTime: number;
}

export interface IHardwareGeneralInfo {
    system: {
        manufacturer: string;
        model: string;
        version: string;
        serial: string;
        uuid: string;
        sku: string;
        virtual: boolean;
    },
    bios: {
        vendor: string;
        version: string;
        releaseDate: string;
        revision: string;
        serial?: string;
    },
    baseboard: {
        manufacturer: string;
        model: string;
        version: string;
        serial: string;
        assetTag?: string;
    }
}

export interface IOSGeneralInfo {
    platform: string;
    distro: string;
    release: string;
    codename: string;
    kernel: string;
    arch: string;
    hostname: string;
    fqdn: string;
    codepage: string;
    logofile: string;
    serial: string;
    build: string;
    servicepack: string;
    uefi: boolean | null;
    hypervizor?: boolean;
    remoteSession?: boolean;
}

export interface ICpuGeneralInfo {
    manufacturer: string;
    brand: string;
    vendor: string;
    family: string;
    model: string;
    stepping: string;
    revision: string;
    voltage: string;
    speed: number;
    speedMin: number;
    speedMax: number;
    governor: string;
    cores: number;
    physicalCores: number;
    efficiencyCores?: number;
    performanceCores?: number;
    processors: number;
    socket: string;
    flags: string;
    virtualization: boolean;
    cache: {
        l1d: number;
        l1i: number;
        l2: number;
        l3: number;
    };
}

export interface ICpuDynamicInfo {
    currentSpeed: {
        min: number;
        max: number;
        avg: number;
        cores: number[];
    },
    temperature: {
        main: number;
        cores: number[];
        max: number;
        socket?: number[];
        chipset?: number;
    }
}

export interface IMemGeneralInfo {
    size: number;
    bank: string;
    type: string;
    ecc?: boolean | null;
    clockSpeed: number | null;
    formFactor: string;
    manufacturer?: string;
    partNum: string;
    serialNum: string;
    voltageConfigured: number | null;
    voltageMin: number | null;
    voltageMax: number | null;
}

export interface IMemDynamicInfo {
    total: number;
    free: number;
    used: number;
    active: number;
    available: number;
    buffcache: number;
    buffers: number;
    cached: number;
    slab: number;
    reclaimable: number;
    swaptotal: number;
    swapused: number;
    swapfree: number;
    writeback: number | null;
    dirty: number | null;
}

export interface IGpuDynamicInfo {
    vendor: string;
    subVendor?: string;
    vendorId?: string;
    model: string;
    deviceId?: string;
    bus: string;
    busAddress?: string;
    vram: number | null;
    vramDynamic: boolean;
    external?: boolean;
    cores?: number;
    metalVersion?: string;
    subDeviceId?: string;
    driverVersion?: string;
    name?: string;
    pciBus?: string;
    pciID?: string;
    fanSpeed?: number;
    memoryTotal?: number;
    memoryUsed?: number;
    memoryFree?: number;
    utilizationGpu?: number;
    utilizationMemory?: number;
    temperatureGpu?: number;
    temperatureMemory?: number;
    powerDraw?: number;
    powerLimit?: number;
    clockCore?: number;
    clockMemory?: number;
}

interface SmartData {
    json_format_version: number[];
    smartctl: {
        version: number[];
        platform_info: string;
        build_info: string;
        argv: string[];
        exit_status: number;
    };
    device: {
        name: string;
        info_name: string;
        type: string;
        protocol: string;
    };
    model_family?: string;
    model_name?: string;
    serial_number?: string;
    firmware_version?: string;
    smart_status: {
        passed: boolean;
    };
    trim?: {
        supported: boolean;
    };
    ata_smart_attributes?: {
        revision: number;
        table: {
            id: number;
            name: string;
            value: number;
            worst: number;
            thresh: number;
            when_failed: string;
            flags: {
                value: number;
                string: string;
                prefailure: boolean;
                updated_online: boolean;
                performance: boolean;
                error_rate: boolean;
                event_count: boolean;
                auto_keep: boolean;
            };
            raw: {
                value: number;
                string: string;
            };
        }[];
    };
    ata_smart_error_log?: {
        summary: {
            revision: number;
            count: number;
        };
    };
    ata_smart_self_test_log?: {
        standard: {
            revision: number;
            table: {
                type: {
                    value: number;
                    string: string;
                };
                status: {
                    value: number;
                    string: string;
                    passed: boolean;
                };
                lifetime_hours: number;
            }[];
            count: number;
            error_count_total: number;
            error_count_outdated: number;
        };
    };
    nvme_pci_vendor?: {
        id: number;
        subsystem_id: number;
    };
    nvme_smart_health_information_log?: {
        critical_warning?: number;
        temperature?: number;
        available_spare?: number;
        available_spare_threshold?: number;
        percentage_used?: number;
        data_units_read?: number;
        data_units_written?: number;
        host_reads?: number;
        host_writes?: number;
        controller_busy_time?: number;
        power_cycles?: number;
        power_on_hours?: number;
        unsafe_shutdowns?: number;
        media_errors?: number;
        num_err_log_entries?: number;
        warning_temp_time?: number;
        critical_comp_time?: number;
        temperature_sensors?: number[];
    };
    user_capacity?: {
        blocks: number;
        bytes: number;
    };
    logical_block_size?: number;
    temperature: {
        current: number;
    };
    power_cycle_count: number;
    power_on_time: {
        hours: number;
    };
}

export interface IDiskGeneralInfo {
    layout: {
        device: string;
        type: string;
        name: string;
        vendor: string;
        size: number;
        bytesPerSector: number;
        totalCylinders: number;
        totalHeads: number;
        totalSectors: number;
        totalTracks: number;
        tracksPerCylinder: number;
        sectorsPerTrack: number;
        firmwareRevision: string;
        serialNum: string;
        interfaceType: string;
        smartStatus: string;
        temperature: null | number;
        smartData?: SmartData;
    }[],

    block: {
        name: string;
        identifier: string;
        type: string;
        fsType: string;
        mount: string;
        size: number;
        physical: string;
        uuid: string;
        label: string;
        model: string;
        serial: string;
        removable: boolean;
        protocol: string;
        group?: string;
        device?: string;
    }[]
}

export interface IDiskDynamicInfo {
    io: {
        rIO: number;
        wIO: number;
        tIO: number;
        rIO_sec: number | null;
        wIO_sec: number | null;
        tIO_sec: number | null;
        rWaitTime: number;
        wWaitTime: number;
        tWaitTime: number;
        rWaitPercent: number | null;
        wWaitPercent: number | null;
        tWaitPercent: number | null;
        ms: number;
    },
    fsSize: {
        fs: string;
        type: string;
        size: number;
        used: number;
        available: number;
        use: number;
        mount: string;
        rw: boolean | null;
    }[]
}

export interface INetworkGeneralInfo {
    iface: string;
    ifaceName: string;
    default: boolean;
    ip4: string;
    ip4subnet: string;
    ip6: string;
    ip6subnet: string;
    mac: string;
    internal: boolean;
    virtual: boolean;
    operstate: string;
    type: string;
    duplex: string;
    mtu: number | null;
    speed: number | null;
    dhcp: boolean;
    dnsSuffix: string;
    ieee8021xAuth: string;
    ieee8021xState: string;
    carrierChanges: number;
}

export interface InetworkDynamicInfo {
    iface: string;
    operstate: string;
    rx_bytes: number;
    rx_dropped: number;
    rx_errors: number;
    tx_bytes: number;
    tx_dropped: number;
    tx_errors: number;
    rx_sec: number;
    tx_sec: number;
    ms: number;
}
